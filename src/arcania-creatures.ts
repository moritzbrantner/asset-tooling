// How Arcania's beasts, flyers, swimmers and engines move (docs/arcania-board.md#movements). `adapters/blender/arcania_creatures.py`
// builds each on a small skeleton of its own; here a movement is a function from a moment to a pose, planned for the creature's own
// legs, and written as few plain keys, because a board of them is downloaded by phones.
//
// A pose turns joints about the creature's own axes (+Y up, +Z ahead, +X its left), in degrees, in its parent's frame, whatever way
// the bones lie. Feet are placed on the ground and the legs follow by inverse kinematics, so a planted foot stays where it stands.
import type { Document, Node } from "@gltf-transform/core";
import {
  add, cross, dot, length, qinv, qmul, qunit, restPoseOf, rotate, scale, sub, unit, worldOf, axisAngle, type Q4, type Rig, type V3,
} from "./skeletal-clip.js";

export const ARCANIA_RIGS = ["quad", "crawler", "flyer", "swimmer", "engine"] as const;
export type ArcaniaRig = (typeof ARCANIA_RIGS)[number];

type Turn = readonly [x: number, y: number, z: number, order?: "z" | undefined];
type Pose = {
  /** Degrees about X, Y and Z: a roll, then a pitch, then a turn. A fourth entry "z" turns first and rolls last, as a wing folds. */
  turn?: Record<string, Turn>;
  /** Metres, in the parent's frame. */
  move?: Record<string, readonly [number, number, number]>;
  /** Metres a foot stands off its resting place, over the ground; `null` lets the leg hang as it is turned. */
  feet?: Record<string, readonly [number, number, number]> | null;
};
export type CreatureClip = {
  name: string; seconds: number; loop: boolean;
  /** Keys a second. */
  rate: number;
  pose: (seconds: number) => Pose;
  /** The speed its feet or wheels go at. */
  metresPerSecond?: number;
  /** When it hits or shoots, in seconds. */
  at?: number;
};
/** What the numbers below follow: how large and heavy a creature is, and how it carries itself. */
type Build = { kind: ArcaniaRig; hip: number; heavy: number; perched?: boolean; planted?: boolean; wheel?: number };

const TAU = Math.PI * 2;
const wave = (t: number, phase = 0) => Math.sin(TAU * (t + phase));
const ease = (t: number) => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x); };
/** 0 before `a`, 1 between `b` and `c`, 0 after `d`. */
const window = (t: number, a: number, b: number, c: number, d: number) => ease((t - a) / (b - a)) * (1 - ease((t - c) / (d - c)));
const mirror = (name: string) => name.replace(/_l$/, "_r");
/** The same turn on both sides: about X alike, about Y and Z mirrored. */
const both = (name: string, x: number, y: number, z: number, order?: "z"): Record<string, Turn> => ({ [name]: [x, y, z, order], [mirror(name)]: [x, -y, -z, order] });
const LEGS = ["fore_l", "fore_r", "hind_l", "hind_r"] as const;

// ---------------------------------------------------------------- on legs

/** One stride: when each foot comes down, and how the body goes with it. */
function stride(names: readonly string[], phases: readonly number[], seconds: number, reach: number, lift: number, duty: number) {
  return {
    metresPerSecond: reach / (duty * seconds),
    feet: (t: number) => Object.fromEntries(names.map((name, k) => {
      const p = ((t / seconds + phases[k]!) % 1 + 1) % 1;
      const z = p < duty ? reach * (0.5 - p / duty) : reach * (ease((p - duty) / (1 - duty)) - 0.5);
      return [name, [0, p < duty ? 0 : lift * Math.sin(Math.PI * (p - duty) / (1 - duty)), z] as const];
    })),
  };
}

function quadClips({ hip, heavy }: Build): CreatureClip[] {
  const slow = 1 + heavy * 0.5, gait = 0.44 * slow, reach = hip * (0.95 - 0.25 * heavy), trot = stride(LEGS, heavy > 0.6 ? [0, 0.5, 0.75, 0.25] : [0, 0.5, 0.5, 0], gait, reach, hip * 0.22, heavy > 0.6 ? 0.62 : 0.5);
  const hitAt = 0.26 * slow, strike = 0.72 * slow, roar = 1.0;
  return [
    { name: "idle", seconds: 3.2, loop: true, rate: 6, pose: (t) => {
      const p = t / 3.2;
      return {
        move: { body: [0, hip * 0.018 * wave(p * 2), 0] },
        turn: { chest: [1.2 * wave(p * 2, 0.1), 0, 0], neck: [-2 + 2.5 * wave(p * 2, 0.2), 9 * wave(p), 0], head: [2 * wave(p * 2, 0.35), 11 * wave(p, -0.06), 3 * wave(p, 0.2)], jaw: [3 + 3 * wave(p * 2), 0, 0], tail_1: [4 * wave(p * 2), 13 * wave(p * 2, 0.15), 0], tail_2: [0, 18 * wave(p * 2, 0), 0], ...both("wing_a_l", 0, -4 * wave(p * 2), 5 * wave(p * 2)) },
        feet: {},
      };
    } },
    { name: "move", seconds: gait, loop: true, rate: 12 / gait, metresPerSecond: trot.metresPerSecond, pose: (t) => {
      const p = t / gait;
      return {
        move: { body: [0, hip * (0.03 + 0.035 * wave(p * 2, 0.1)) * (1 - heavy * 0.5), 0] },
        turn: { body: [0, 0, 2.5 * wave(p)], chest: [2 * wave(p * 2), 3 * wave(p), 0], neck: [-6 - 4 * wave(p * 2, 0.1), 0, 0], head: [5 + 4 * wave(p * 2, 0.25), 0, 0], jaw: [8, 0, 0], tail_1: [10 + 6 * wave(p * 2), 8 * wave(p), 0], tail_2: [6 * wave(p * 2, 0.2), 10 * wave(p, 0.2), 0], ...both("wing_a_l", 0, 0, 12 + 8 * wave(p * 2)) },
        feet: trot.feet(t),
      };
    } },
    // Back on its haunches, then the whole body goes into the bite.
    { name: "strike", seconds: strike, loop: false, rate: 15, at: hitAt, pose: (t) => {
      const back = window(t, 0, hitAt * 0.55, hitAt * 0.6, hitAt), hit = window(t, hitAt * 0.55, hitAt, hitAt * 1.25, strike);
      return {
        move: { body: [0, hip * (-0.10 * back + 0.06 * hit), hip * (-0.30 * back + 0.62 * hit)] },
        turn: { body: [-9 * back + 7 * hit, 0, 0], chest: [-7 * back + 6 * hit, 0, 0], neck: [-24 * back + 22 * hit, 0, 0], head: [-10 * back + 8 * hit, 0, 0], jaw: [32 * back * (1 - hit) + 6 * hit, 0, 0], tail_1: [-14 * back + 24 * hit, 0, 0], tail_2: [-10 * back + 14 * hit, 0, 0], ...both("wing_a_l", 0, 0, 46 * back - 10 * hit) },
        feet: { fore_l: [0, hip * 0.35 * window(t, hitAt * 0.5, hitAt * 0.8, hitAt * 0.85, hitAt * 1.2), hip * 0.40 * hit], fore_r: [0, hip * 0.25 * window(t, hitAt * 0.6, hitAt * 0.9, hitAt * 0.95, hitAt * 1.3), hip * 0.28 * hit] },
      };
    } },
    { name: "cast", seconds: roar, loop: false, rate: 12, at: 0.42, pose: (t) => {
      const up = window(t, 0, 0.34, 0.62, roar), shake = up * Math.sin(t * 46);
      return {
        move: { body: [0, hip * 0.05 * up, -hip * 0.10 * up] },
        turn: { body: [-8 * up, 0, 0], chest: [-9 * up, 0, 0], neck: [-26 * up, 2 * shake, 0], head: [-16 * up, 3 * shake, 0], jaw: [38 * up, 0, 0], tail_1: [-22 * up, 0, 0], tail_2: [-16 * up, 8 * shake, 0], ...both("wing_a_l", 0, 0, 34 * up) },
        feet: {},
      };
    } },
    { name: "hurt", seconds: 0.5, loop: false, rate: 15, pose: (t) => {
      const hit = window(t, 0, 0.07, 0.12, 0.5);
      return { move: { body: [hip * 0.05 * hit, -hip * 0.10 * hit, -hip * 0.26 * hit] }, turn: { body: [4 * hit, 5 * hit, 9 * hit], chest: [6 * hit, 8 * hit, 0], neck: [-10 * hit, 22 * hit, 0], head: [16 * hit, 14 * hit, 12 * hit], jaw: [20 * hit, 0, 0], tail_1: [26 * hit, 0, 0], ...both("wing_a_l", 0, 0, 22 * hit) }, feet: {} };
    } },
    { name: "death", seconds: 1.1, loop: false, rate: 12, pose: (t) => {
      const kneel = ease(t / 0.35), fall = ease((t - 0.25) / 0.45), rest = 0.12 * Math.sin(Math.min(1, Math.max(0, (t - 0.7) / 0.25)) * Math.PI);
      const limp = (k: number) => [(-24 + 46 * (k % 2)) * fall, 0, (k % 2 ? -7 : 7) * fall] as const;
      return {
        move: { body: [hip * 0.32 * fall, -hip * (0.24 * kneel + 0.44 * fall - 0.05 * rest), 0] },
        turn: { body: [7 * kneel * (1 - fall), 0, -84 * fall + 7 * rest], neck: [16 * kneel, 0, -10 * fall], head: [18 * kneel, 0, -12 * fall], jaw: [16 * fall, 0, 0], tail_1: [16 * fall, 0, 0], tail_2: [12 * fall, 0, 0], ...both("wing_a_l", 0, -20 * fall, -26 * fall),
          ...Object.fromEntries(LEGS.flatMap((leg, k) => { const [who, side] = leg.split("_"); return [[`${who}_a_${side}`, limp(k)], [`${who}_b_${side}`, [(k < 2 ? -30 : 34) * (kneel * 0.7 + fall * 0.3), 0, 0] as const]]; })) },
        feet: null,
      };
    } },
  ];
}

const SIX = [0, 1, 2].flatMap((k) => [`leg${k}_l`, `leg${k}_r`]);

function crawlerClips({ hip }: Build): CreatureClip[] {
  const gait = 0.5, walk = stride(SIX, [0, 0.5, 0.5, 0, 0, 0.5], gait, hip * 1.0, hip * 0.30, 0.55), hitAt = 0.32;
  const open = (angle: number) => both("shell_l", 0, -angle * 0.4, angle);
  return [
    { name: "idle", seconds: 2.8, loop: true, rate: 6, pose: (t) => {
      const p = t / 2.8, buzz = window(p, 0.62, 0.68, 0.76, 0.84);
      return { move: { body: [0, hip * 0.05 * wave(p * 2), 0] }, turn: { body: [1.5 * wave(p), 0, 0], head: [3 * wave(p * 2, 0.2), 8 * wave(p), 0], ...open(9 * buzz) }, feet: {} };
    } },
    { name: "move", seconds: gait, loop: true, rate: 12 / gait, metresPerSecond: walk.metresPerSecond, pose: (t) => {
      const p = t / gait;
      return { move: { body: [0, hip * (0.06 + 0.05 * wave(p * 2)), 0] }, turn: { body: [0, 3 * wave(p), 2 * wave(p, 0.25)], head: [2 * wave(p * 2), -4 * wave(p), 0] }, feet: walk.feet(t) };
    } },
    { name: "strike", seconds: 0.85, loop: false, rate: 15, at: hitAt, pose: (t) => {
      const back = window(t, 0, 0.2, 0.22, hitAt), hit = window(t, 0.2, hitAt, 0.4, 0.85);
      return { move: { body: [0, hip * (0.16 * back - 0.08 * hit), hip * (-0.62 * back + 1.15 * hit)] }, turn: { body: [-12 * back + 8 * hit, 0, 0], head: [16 * back - 26 * hit, 0, 0], ...open(14 * back) }, feet: {} };
    } },
    { name: "cast", seconds: 1, loop: false, rate: 15, at: 0.4, pose: (t) => {
      const up = window(t, 0, 0.3, 0.65, 1);
      return { move: { body: [0, hip * 0.20 * up, 0] }, turn: { body: [-13 * up, 0, 0], head: [-9 * up, 0, 0], ...open((42 + 5 * Math.sin(t * 60)) * up) }, feet: { leg0_l: [0, hip * 0.6 * up, hip * 0.25 * up], leg0_r: [0, hip * 0.6 * up, hip * 0.25 * up] } };
    } },
    { name: "hurt", seconds: 0.5, loop: false, rate: 15, pose: (t) => {
      const hit = window(t, 0, 0.07, 0.12, 0.5);
      return { move: { body: [0, -hip * 0.30 * hit, -hip * 0.42 * hit] }, turn: { body: [5 * hit, 4 * hit, 8 * hit], head: [18 * hit, 10 * hit, 0], ...open(12 * hit) }, feet: {} };
    } },
    { name: "death", seconds: 1.15, loop: false, rate: 12, pose: (t) => {
      const over = ease(t / 0.55), curl = ease((t - 0.45) / 0.5);
      return {
        move: { body: [hip * 0.5 * over, hip * (1.1 * Math.sin(Math.PI * Math.min(1, t / 0.55)) - 0.05 * over), 0] },
        turn: { body: [0, 14 * over, -176 * over], head: [18 * curl, 0, 0], ...Object.fromEntries(SIX.flatMap((leg, k) => { const [name, side] = leg.split("_"), s = side === "l" ? 1 : -1; return [[`${name}_a_${side}`, [0, 0, s * (24 * over - 8 * (k % 3) * curl)] as const], [`${name}_b_${side}`, [0, 0, -s * 58 * curl] as const]]; })) },
        feet: null,
      };
    } },
  ];
}

// ---------------------------------------------------------------- in the air and in the water

function flyerClips({ hip, heavy, perched }: Build): CreatureClip[] {
  const beat = 0.62 + heavy * 0.36, hitAt = 0.36, fold = { ...both("wing_a_l", 0, 84, 100, "z"), ...both("wing_b_l", 0, 4, 0), ...both("wing_c_l", 0, 4, 0) };
  // A folded wing also slides together, for its feathers are plates that cannot overlap otherwise.
  const tuck = (share: number) => ({ wing_b_l: [-0.15 * share, 0, 0] as const, wing_b_r: [0.15 * share, 0, 0] as const, wing_c_l: [-0.15 * share, 0, 0] as const, wing_c_r: [0.15 * share, 0, 0] as const });
  const flap = (p: number, strength = 1) => ({
    ...both("wing_a_l", 6 * wave(p, 0.25) * strength, 0, (4 + 34 * wave(p)) * strength), ...both("wing_b_l", 0, 6 * wave(p, 0.1), (-4 + 26 * wave(p, -0.12)) * strength), ...both("wing_c_l", 0, 8 * wave(p), (-2 + 22 * wave(p, -0.24)) * strength),
  });
  const air = (p: number) => ({ body: [0, hip * (0.42 - 0.07 * wave(p, 0.2)), 0] as const });
  const legs = both("leg_a_l", 38, 0, 0);
  const wings = (share: number, open: Record<string, Turn>, shut: Record<string, Turn> = fold): Record<string, Turn> =>
    Object.fromEntries(Object.keys(shut).map((name) => [name, [...[0, 1, 2].map((k) => (shut[name]![k] as number) * (1 - share) + ((open[name]?.[k] as number | undefined) ?? 0) * share), shut[name]![3]] as unknown as Turn]));
  const idle: CreatureClip = perched
    ? { name: "idle", seconds: 3.4, loop: true, rate: 6, pose: (t) => {
      const p = t / 3.4;
      return { move: { ...tuck(1), body: [0, hip * 0.012 * wave(p * 2), 0] }, turn: { ...fold, body: [1.2 * wave(p * 2), 0, 0], neck: [0, 4 * wave(p), 0], head: [3 * wave(p * 2, 0.2), 34 * Math.tanh(3 * wave(p)), 6 * wave(p, 0.2)], tail_1: [3 * wave(p * 2), 0, 0] } };
    } }
    : { name: "idle", seconds: beat * 2, loop: true, rate: 12 / beat, pose: (t) => {
      const p = t / beat;
      return { move: air(p), turn: { ...flap(p), ...legs, body: [-6 + 3 * wave(p, 0.2), 0, 0], neck: [4 - 3 * wave(p, 0.2), 7 * wave(p / 2), 0], head: [2, 9 * wave(p / 2, -0.05), 0], tail_1: [8 * wave(p, 0.3), 0, 0], tail_2: [10 * wave(p, 0.15), 6 * wave(p / 2), 0] } };
    } };
  const quick = beat * 0.72;
  return [
    idle,
    { name: "move", seconds: quick, loop: true, rate: 12 / quick, pose: (t) => {
      const p = t / quick;
      return { move: { body: [0, hip * (0.46 - 0.05 * wave(p, 0.2)), 0] }, turn: { ...flap(p, 1.1), ...both("leg_a_l", 62, 0, 0), body: [15, 0, 0], neck: [-12, 0, 0], head: [-4, 0, 0], tail_1: [-6 + 6 * wave(p, 0.3), 0, 0], tail_2: [8 * wave(p, 0.15), 0, 0] } };
    } },
    // Up with raised wings, then down on it with the claws ahead.
    { name: "strike", seconds: 0.95, loop: false, rate: 15, at: hitAt, pose: (t) => {
      const up = window(t, 0, 0.2, 0.24, hitAt), hit = window(t, 0.22, hitAt, 0.46, 0.95), base = perched ? window(t, 0, 0.12, 0.8, 0.95) : 1;
      return { move: { ...tuck(1 - base), body: [0, hip * (0.42 * base + 0.30 * up - 0.10 * hit), hip * (-0.32 * up + 0.85 * hit)] },
        turn: { ...wings(perched ? base : 1, { ...both("wing_a_l", 0, -10 * up + 14 * hit, 52 * up - 20 * hit + 4), ...both("wing_b_l", 0, 0, 24 * up - 22 * hit), ...both("wing_c_l", 0, 0, 14 * up - 18 * hit) }), ...both("leg_a_l", 30 * base - 74 * hit, 0, 0), body: [-20 * up - 8 * hit, 0, 0], neck: [6 * up + 18 * hit, 0, 0], head: [14 * hit, 0, 0], jaw: [26 * up, 0, 0], tail_1: [22 * hit, 0, 0], tail_2: [16 * hit, 0, 0] } };
    } },
    // A cry with the wings wide open: breath, a gust, a page of magic.
    { name: "cast", seconds: 1, loop: false, rate: 15, at: 0.42, pose: (t) => {
      const up = window(t, 0, 0.32, 0.6, 1), base = perched ? ease(t / 0.25) * (1 - ease((t - 0.75) / 0.25)) : 1;
      return { move: { ...tuck(1 - base), body: [0, hip * ((perched ? 0.05 : 0.42) * base + 0.12 * up), -hip * 0.12 * up] },
        turn: { ...wings(base, { ...both("wing_a_l", 0, -12 * up, 4 + 32 * up), ...both("wing_b_l", 0, 0, 10 * up), ...both("wing_c_l", 0, 0, 6 * up + 6 * Math.sin(t * 40) * up) }), ...both("leg_a_l", perched ? 0 : 38, 0, 0), body: [-16 * up, 0, 0], neck: [-8 * up + 22 * window(t, 0.32, 0.42, 0.6, 1), 0, 0], head: [6 * up, 0, 0], jaw: [34 * up, 0, 0], tail_1: [16 * up, 0, 0] } };
    } },
    { name: "hurt", seconds: 0.5, loop: false, rate: 15, pose: (t) => {
      const hit = window(t, 0, 0.07, 0.14, 0.5);
      return { move: { ...tuck(perched ? 1 - 0.5 * hit : 0), body: [0, hip * ((perched ? 0 : 0.42) - 0.12 * hit), -hip * 0.24 * hit] }, turn: { ...wings(perched ? 0.5 * hit : 1, { ...both("wing_a_l", 0, 0, 4 + 30 * hit), ...both("wing_b_l", 0, 0, 24 * hit) }), ...both("leg_a_l", perched ? 0 : 38, 0, 0), body: [-14 * hit, 8 * hit, 12 * hit], neck: [18 * hit, 14 * hit, 0], head: [14 * hit, 10 * hit, 0], jaw: [24 * hit, 0, 0], tail_1: [20 * hit, 0, 0] } };
    } },
    { name: "death", seconds: 1.15, loop: false, rate: 12, pose: (t) => {
      const fall = Math.min(1, (t / 0.62) ** 2), lie = ease((t - 0.5) / 0.35);
      return { move: { ...tuck(perched ? 1 - ease(t / 0.4) : 0), body: [0, hip * ((perched ? 0 : 0.42) * (1 - fall) - 0.52 * fall), 0] }, turn: { ...wings(perched ? ease(t / 0.4) : 1, { ...both("wing_a_l", 0, 10 * lie, 58 * (1 - lie) * ease(t / 0.2) + 6 * lie), ...both("wing_b_l", 0, 0, 30 * (1 - lie) - 16 * lie), ...both("wing_c_l", 0, 0, 20 * (1 - lie) - 10 * lie) }), ...both("leg_a_l", 70 * fall, 0, 0), body: [16 * fall, 46 * ease(t / 0.7), 14 * lie], neck: [14 * lie, 26 * lie, 0], head: [10 * lie, 20 * lie, 20 * lie], jaw: [14 * lie, 0, 0], tail_1: [-10 * lie, 14 * lie, 0] } };
    } },
  ];
}

function swimmerClips({ hip, planted }: Build): CreatureClip[] {
  const parts = planted ? 5 : 4, hitAt = 0.42;
  const sway = (p: number, amount: number, axis: "x" | "y") => Object.fromEntries(Array.from({ length: parts }, (_, k) => {
    const angle = amount * wave(p, -k * 0.13) * (0.5 + k * 0.22);
    return [`part_${k + 1}`, axis === "x" ? [angle, 0, 0] as const : [angle * 0.3, angle, 0] as const];
  }));
  const bob = (p: number) => ({ part_1: [0, planted ? 0 : hip * 0.08 * wave(p), 0] as const });
  const bend = (angles: readonly number[]) => Object.fromEntries(angles.map((angle, k) => [`part_${k + 1}`, [angle, 0, 0] as const]));
  const fins = (p: number) => ({ ...both("fin_l", 8 * wave(p, 0.2), 0, 14 * wave(p)), ...both("fluke_l", 16 * wave(p, -0.4), 0, 0) });
  return [
    { name: "idle", seconds: 3, loop: true, rate: 6, pose: (t) => {
      const p = t / 3;
      return { move: bob(p), turn: { ...sway(p, planted ? 7 : 6, planted ? "y" : "x"), ...fins(p), head: [-3 + 3 * wave(p, 0.4), 6 * wave(p, 0.2), 0], jaw: [5 + 5 * wave(p, 0.1), 0, 0], coil: [6 * wave(p, 0.5), 0, 5 * wave(p)] } };
    } },
    { name: "move", seconds: 0.9, loop: true, rate: 13, pose: (t) => {
      const p = t / 0.9;
      return { move: bob(p), turn: { ...sway(p, planted ? 9 : 13, planted ? "y" : "x"), ...fins(p), head: [-6 * wave(p, 0.4), 0, 0], jaw: [4, 0, 0], coil: [14 * wave(p), 0, 0] } };
    } },
    { name: "strike", seconds: 1, loop: false, rate: 15, at: hitAt, pose: (t) => {
      const back = window(t, 0, 0.26, 0.28, hitAt), hit = window(t, 0.27, hitAt, 0.52, 1);
      return planted
        ? { turn: { ...bend([-10 * back + 16 * hit, -14 * back + 20 * hit, -14 * back + 24 * hit, -8 * back + 10 * hit, 14 * back - 22 * hit]), head: [10 * back - 24 * hit, 0, 0], jaw: [38 * Math.max(back, 1 - ease(Math.abs(t - 0.3) / 0.14)), 0, 0], ...both("fin_l", 0, 0, 30 * back - 20 * hit), coil: [0, 0, 18 * back] } }
        : { move: { part_1: [0, hip * (0.12 * back - 0.06 * hit), hip * (-0.30 * back + 0.72 * hit)] }, turn: { ...bend([-16 * back + 14 * hit, 8 * back - 8 * hit, 12 * back - 12 * hit, 16 * back - 18 * hit]), jaw: [26 * back, 0, 0], ...both("fin_l", 0, 0, 34 * back - 26 * hit), ...both("fluke_l", 24 * back - 24 * hit, 0, 0) } };
    } },
    { name: "cast", seconds: 1.1, loop: false, rate: 13, at: 0.45, pose: (t) => {
      const up = window(t, 0, 0.36, 0.7, 1.1), shake = up * Math.sin(t * 40);
      return { move: { part_1: [0, planted ? 0 : hip * 0.18 * up, 0] }, turn: { ...bend(planted ? [-5 * up, -8 * up, -14 * up, -10 * up, -8 * up] : [-24 * up, 9 * up, 9 * up, 12 * up]), head: [-8 * up, 2 * shake, 0], jaw: [44 * up, 0, 0], ...both("fin_l", 0, 0, 36 * up), coil: [0, 0, 20 * up] } };
    } },
    { name: "hurt", seconds: 0.5, loop: false, rate: 15, pose: (t) => {
      const hit = window(t, 0, 0.07, 0.14, 0.5);
      return { move: { part_1: [0, planted ? 0 : -hip * 0.06 * hit, planted ? 0 : -hip * 0.20 * hit] }, turn: { ...bend([-6 * hit, -8 * hit, -8 * hit, 6 * hit, 10 * hit].slice(0, parts)), head: [16 * hit, 18 * hit, 10 * hit], jaw: [22 * hit, 0, 0], ...both("fin_l", 0, 0, -26 * hit) } };
    } },
    { name: "death", seconds: 1.2, loop: false, rate: 12, pose: (t) => {
      const go = ease(t / 1.1), sink = Math.min(1, (t / 1.1) ** 2);
      return planted
        ? { move: { part_1: [0, -hip * 1.35 * sink, hip * 0.1 * go], coil: [0, -hip * 0.5 * sink, 0] }, turn: { ...bend([-14 * go, -20 * go, -10 * go, 18 * go, 30 * go]), head: [30 * go, 0, 24 * go], jaw: [26 * go, 0, 0] } }
        : { move: { part_1: [0, -hip * 0.62 * sink, 0] }, turn: { ...bend([14 * go, 4 * go, -8 * go, -14 * go]), part_1: [12 * go, 0, 78 * go], ...both("fin_l", 0, 0, -20 * go), jaw: [14 * go, 0, 0] } };
    } },
  ];
}

// ---------------------------------------------------------------- engines

function engineClips(name: string, { wheel = 0.13 }: Build): CreatureClip[] {
  const roll = (angle: number) => Object.fromEntries([0, 1].flatMap((k) => [[`wheel${k}_l`, [angle, 0, 0] as const], [`wheel${k}_r`, [angle, 0, 0] as const]]));
  // A loop is one turn of the wheels.
  const seconds = wheel * 6, metresPerSecond = (TAU * wheel) / seconds;
  const shots: Record<string, { at: number; seconds: number; pose: (t: number) => Pose }> = {
    ballista: { at: 0.12, seconds: 1, pose: (t) => {
      const loose = ease((t - 0.09) / 0.05) * (1 - ease((t - 0.5) / 0.45)), kick = window(t, 0.1, 0.16, 0.18, 0.5), aim = window(t, 0, 0.1, 0.4, 0.8);
      return { move: { body: [0, 0, -0.09 * kick], string: [0, 0, 0.30 * loose] }, turn: { arm: [-7 * aim - 5 * kick, 0, 0], ...both("bow_l", 0, -16 * loose, 0), body: [-3 * kick, 0, 0] } };
    } },
    trebuchet: { at: 0.42, seconds: 1.5, pose: (t) => {
      const swing = Math.min(1, Math.max(0, (t - 0.12) / 0.34)) ** 2, back = ease((t - 0.8) / 0.65), over = 8 * Math.sin(Math.min(1, Math.max(0, (t - 0.46) / 0.3)) * Math.PI);
      const angle = (138 * swing + over) * (1 - back);
      return { move: { body: [0, 0, -0.05 * window(t, 0.40, 0.46, 0.5, 0.8)] }, turn: { arm: [angle, 0, 0], sling: [60 * window(t, 0.15, 0.34, 0.42, 0.52) - angle * 0.35, 0, 0], body: [3 * window(t, 0.40, 0.46, 0.5, 0.8), 0, 0] } };
    } },
    cannon: { at: 0.16, seconds: 0.95, pose: (t) => {
      const kick = window(t, 0.15, 0.2, 0.24, 0.8), aim = window(t, 0, 0.12, 0.5, 0.9);
      return { move: { body: [0, 0, -0.20 * kick], arm: [0, 0, -0.10 * window(t, 0.15, 0.19, 0.2, 0.5)] }, turn: { arm: [-9 * aim - 8 * kick, 0, 0], body: [-5 * kick, 0, 0], ...roll(-55 * kick) } };
    } },
  };
  const shot = shots[name]!;
  return [
    { name: "idle", seconds: 3, loop: true, rate: 4, pose: (t) => ({ turn: { arm: [0.9 * wave(t / 3) - 1, 0, 0], sling: [5 * wave(t / 3, 0.2), 0, 0] } }) },
    { name: "move", seconds, loop: true, rate: 12 / seconds, metresPerSecond, pose: (t) => ({ move: { body: [0, 0.008 * wave(t / seconds), 0] }, turn: { ...roll((360 * t) / seconds), arm: [1.5 * wave(t / seconds), 0, 0] } }) },
    { name: "strike", ...shot, loop: false, rate: 20 },
    { name: "cast", ...shot, loop: false, rate: 20 },
    { name: "hurt", seconds: 0.5, loop: false, rate: 15, pose: (t) => { const hit = window(t, 0, 0.06, 0.12, 0.5); return { move: { body: [0, 0, -0.07 * hit] }, turn: { body: [-5 * hit, 4 * hit, 5 * hit], arm: [-6 * hit, 0, 0] } }; } },
    { name: "death", seconds: 1.1, loop: false, rate: 12, pose: (t) => {
      const fall = Math.min(1, (t / 0.5) ** 2), off = ease((t - 0.1) / 0.6);
      return { move: { body: [0, -wheel * 0.75 * fall, 0], wheel0_l: [0.16 * off, 0, 0.06 * off], wheel0_r: [-0.12 * off, wheel * 0.5 * off, 0] }, turn: { body: [6 * fall, 0, 15 * fall], arm: [26 * off, 0, 14 * off], wheel0_l: [0, 0, -76 * off], wheel1_r: [0, 0, 28 * off], sling: [40 * off, 0, 0] } };
    } },
  ];
}

/** Each creature's build. A name `adapters/blender/arcania_creatures.py` has and this lacks fails the build. */
export const ARCANIA_CREATURES: Readonly<Record<string, Build>> = {
  hound: { kind: "quad", hip: 0.5, heavy: 0.1 }, lynx: { kind: "quad", hip: 0.45, heavy: 0 }, bear: { kind: "quad", hip: 0.5, heavy: 0.8 }, elk: { kind: "quad", hip: 0.66, heavy: 0.2 }, horse: { kind: "quad", hip: 0.62, heavy: 0.1 },
  mouse: { kind: "quad", hip: 0.23, heavy: 0 }, tortoise: { kind: "quad", hip: 0.22, heavy: 1 }, burr: { kind: "quad", hip: 0.2, heavy: 0 }, drake: { kind: "quad", hip: 0.42, heavy: 0.4 },
  beetle: { kind: "crawler", hip: 0.24, heavy: 0.5 }, owl: { kind: "flyer", hip: 0.42, heavy: 0, perched: true }, roc: { kind: "flyer", hip: 0.52, heavy: 0.6 }, wyvern: { kind: "flyer", hip: 0.52, heavy: 0.4 },
  whale: { kind: "swimmer", hip: 0.52, heavy: 1 }, leviathan: { kind: "swimmer", hip: 0.9, heavy: 1, planted: true },
  ballista: { kind: "engine", hip: 0.2, heavy: 1, wheel: 0.13 }, trebuchet: { kind: "engine", hip: 0.2, heavy: 1, wheel: 0.12 }, cannon: { kind: "engine", hip: 0.2, heavy: 1, wheel: 0.2 },
};

export function creatureClips(name: string): CreatureClip[] {
  const build = ARCANIA_CREATURES[name];
  if (!build) throw new Error(`${name} has no movements: add it to ARCANIA_CREATURES`);
  switch (build.kind) {
    case "quad": return quadClips(build);
    case "crawler": return crawlerClips(build);
    case "flyer": return flyerClips(build);
    case "swimmer": return swimmerClips(build);
    case "engine": return engineClips(name, build);
  }
}

// ---------------------------------------------------------------- from poses to joints

const degrees = (value: number) => (value * Math.PI) / 180;
function turnOf([x, y, z, order]: Turn): Q4 {
  const about = { x: axisAngle([1, 0, 0], degrees(x)), y: axisAngle([0, 1, 0], degrees(y)), z: axisAngle([0, 0, 1], degrees(z)) };
  return order ? qmul(about.z, qmul(about.y, about.x)) : qmul(about.y, qmul(about.x, about.z));
}
/** The turn that takes the frame of `a` with the side `n` to that of `b` with the side `m`. */
function frameTurn(a: V3, n: V3, b: V3, m: V3): Q4 {
  const basis = (ahead: V3, side: V3) => { const y = unit(ahead), x = unit(sub(side, scale(y, dot(side, y)))); return [x, y, cross(x, y)] as const; };
  const [ax, ay, az] = basis(a, n), [bx, by, bz] = basis(b, m);
  const r = (i: 0 | 1 | 2, j: 0 | 1 | 2) => bx[i] * ax[j] + by[i] * ay[j] + bz[i] * az[j];
  const trace = r(0, 0) + r(1, 1) + r(2, 2);
  if (trace > 0) { const s = Math.sqrt(trace + 1) * 2; return qunit([(r(2, 1) - r(1, 2)) / s, (r(0, 2) - r(2, 0)) / s, (r(1, 0) - r(0, 1)) / s, s / 4]); }
  if (r(0, 0) > r(1, 1) && r(0, 0) > r(2, 2)) { const s = Math.sqrt(1 + r(0, 0) - r(1, 1) - r(2, 2)) * 2; return qunit([s / 4, (r(0, 1) + r(1, 0)) / s, (r(0, 2) + r(2, 0)) / s, (r(2, 1) - r(1, 2)) / s]); }
  if (r(1, 1) > r(2, 2)) { const s = Math.sqrt(1 + r(1, 1) - r(0, 0) - r(2, 2)) * 2; return qunit([(r(0, 1) + r(1, 0)) / s, s / 4, (r(1, 2) + r(2, 1)) / s, (r(0, 2) - r(2, 0)) / s]); }
  const s = Math.sqrt(1 + r(2, 2) - r(0, 0) - r(1, 1)) * 2;
  return qunit([(r(0, 2) + r(2, 0)) / s, (r(1, 2) + r(2, 1)) / s, s / 4, (r(1, 0) - r(0, 1)) / s]);
}

export type Placed = { r: Q4[]; t: V3[]; p: V3[] };

/** The joints' own turns and places for a pose, and where they stand. */
export function placeCreature(rig: Rig, pose: Pose): Placed {
  const rest = worldOf(rig, restPoseOf(rig));
  const frame: Q4[] = [], p: V3[] = [];
  const at = (name: string) => rig.index.get(name);
  const legs = new Map<number, { a: number; b: number; c: number; foot: string }>();
  if (pose.feet !== null) for (const name of rig.names) {
    const leg = /^(.+)_a_([lr])$/.exec(name);
    if (!leg || leg[1] === "wing" || leg[1] === "leg") continue;
    const [a, b, c] = ["a", "b", "c"].map((k) => at(`${leg[1]}_${k}_${leg[2]}`));
    if (a !== undefined && b !== undefined && c !== undefined) legs.set(a, { a, b, c, foot: `${leg[1]}_${leg[2]}` });
  }
  const forced = new Map<number, Q4>();
  rig.names.forEach((name, j) => {
    const parent = rig.parent[j]!, above: Q4 = parent < 0 ? [0, 0, 0, 1] : frame[parent]!, from: V3 = parent < 0 ? [0, 0, 0] : p[parent]!;
    const offset = sub(rest.p[j]!, parent < 0 ? [0, 0, 0] : rest.p[parent]!), move = pose.move?.[name];
    p[j] = add(from, rotate(above, move ? add(offset, move) : offset));
    const leg = legs.get(j);
    if (leg) {
      // The leg's plane holds the ankle and stands upright; the knee keeps to the side it rests on.
      const a = rest.p[leg.a]!, b = rest.p[leg.b]!, c = rest.p[leg.c]!, shift = pose.feet?.[leg.foot] ?? [0, 0, 0];
      const upper = length(sub(b, a)), lower = length(sub(c, b)), target = add(c, shift), line = sub(target, p[j]!), far = Math.min(length(line), (upper + lower) * 0.999);
      const normal = (way: V3): V3 => { const flat: V3 = [way[0], 0, way[2]], side = Math.abs(way[0]) > 0.5 * Math.abs(way[1]) ? cross([0, 1, 0], flat) : [1, 0, 0] as V3; return unit(side); };
      const n0 = normal(sub(c, a)), n1 = normal(line), sign = Math.sign(dot(cross(sub(c, a), sub(b, a)), n0)) || 1;
      const cos = Math.min(1, Math.max(-1, (upper * upper + far * far - lower * lower) / (2 * upper * far))), ahead = unit(line);
      const knee = add(p[j]!, scale(rotate(axisAngle(n1, sign * Math.acos(cos)), ahead), upper)), foot = add(p[j]!, scale(ahead, far));
      forced.set(leg.a, frameTurn(sub(b, a), n0, sub(knee, p[j]!), n1));
      forced.set(leg.b, frameTurn(sub(c, b), n0, sub(foot, knee), n1));
      forced.set(leg.c, [0, 0, 0, 1]);
    }
    frame[j] = forced.get(j) ?? qmul(above, turnOf(pose.turn?.[name] ?? [0, 0, 0]));
  });
  const world = rig.names.map((_, j) => qmul(frame[j]!, rest.r[j]!));
  return {
    p,
    r: rig.names.map((_, j) => qunit(rig.parent[j]! < 0 ? world[j]! : qmul(qinv(world[rig.parent[j]!]!), world[j]!))),
    t: rig.names.map((_, j) => (rig.parent[j]! < 0 ? p[j]! : rotate(qinv(world[rig.parent[j]!]!), sub(p[j]!, p[rig.parent[j]!]!)))),
  };
}

/** The skeleton below a joint. Several creatures share a file and the names of their joints, so a name would not do. */
function rigBelow(start: Node) {
  const rig: Rig = { names: [], parent: [], translation: [], rotation: [], index: new Map() }, nodes: Node[] = [];
  const visit = (node: Node, parent: number) => {
    const at = nodes.push(node) - 1;
    (rig.index as Map<string, number>).set(node.getName(), at);
    rig.names.push(node.getName()); rig.parent.push(parent);
    rig.translation.push([...node.getTranslation()] as V3); rig.rotation.push([...node.getRotation()] as Q4);
    for (const child of node.listChildren()) visit(child, at);
  };
  visit(start, -1);
  return { rig, nodes };
}

export type CreatureMovement = { name: string; seconds: number; loop: boolean; metresPerSecond: number; at?: number; slideMetres: number };

/** Writes a creature's movements as animations named `<creature>.<movement>`, and measures how far a planted foot slides. */
export function putCreatureClips(document: Document, creature: string, root: Node): CreatureMovement[] {
  const { rig, nodes } = rigBelow(root), rest = restPoseOf(rig), restAt = worldOf(rig, rest).p, buffer = document.getRoot().listBuffers()[0] ?? document.createBuffer();
  return creatureClips(creature).map((clip) => {
    const count = Math.max(2, Math.round(clip.seconds * clip.rate) + 1), times = Float32Array.from({ length: count }, (_, k) => (clip.seconds * k) / (count - 1));
    const frames = Array.from(times, (t) => placeCreature(rig, clip.pose(t)));
    if (clip.loop) frames[count - 1] = frames[0]!;
    const animation = document.createAnimation(`${creature}.${clip.name}`), input = document.createAccessor().setType("SCALAR").setArray(times).setBuffer(buffer);
    const write = (j: number, path: "rotation" | "translation", type: "VEC4" | "VEC3", values: number[][], base: readonly number[]) => {
      const still = values.every((value) => value.every((x, k) => Math.abs(x - base[k]!) < 1e-4) || (path === "rotation" && value.every((x, k) => Math.abs(x + base[k]!) < 1e-4)));
      if (still) return;
      if (path === "rotation") values.forEach((value, k) => { if (k && value.reduce((sum, x, i) => sum + x * values[k - 1]![i]!, 0) < 0) value.forEach((x, i) => { value[i] = -x; }); });
      const sampler = document.createAnimationSampler().setInput(input).setOutput(document.createAccessor().setType(type).setArray(Float32Array.from(values.flat())).setBuffer(buffer)).setInterpolation("LINEAR");
      const target = nodes[j]!;
      animation.addSampler(sampler).addChannel(document.createAnimationChannel().setTargetNode(target).setTargetPath(path).setSampler(sampler));
    };
    rig.names.forEach((_, j) => {
      write(j, "rotation", "VEC4", frames.map((frame) => [...frame.r[j]!]), rest.r[j]!);
      write(j, "translation", "VEC3", frames.map((frame) => [...frame.t[j]!]), rest.t[j]!);
    });
    // A foot on the ground goes back exactly as fast as the creature goes ahead.
    let slideMetres = 0;
    if (clip.name === "move") rig.names.forEach((name, j) => {
      if (!/^(fore|hind|leg\d)_c_/.test(name)) return;
      for (let k = 1; k < count; k += 1) {
        const [a, b] = [frames[k - 1]!.p[j]!, frames[k]!.p[j]!];
        if (a[1] - restAt[j]![1] < 1e-3 && b[1] - restAt[j]![1] < 1e-3) slideMetres = Math.max(slideMetres, Math.hypot(b[0] - a[0], b[2] - a[2] + clip.metresPerSecond! * (times[k]! - times[k - 1]!)));
      }
    });
    animation.setExtras({ metresPerSecond: clip.metresPerSecond ?? 0, ...(clip.at === undefined ? {} : { at: clip.at }) });
    return { name: clip.name, seconds: Math.round(clip.seconds * 1e4) / 1e4, loop: clip.loop, metresPerSecond: Math.round((clip.metresPerSecond ?? 0) * 1e4) / 1e4, ...(clip.at === undefined ? {} : { at: Math.round(clip.at * 1e4) / 1e4 }), slideMetres: Math.round(slideMetres * 1e4) / 1e4 };
  });
}
