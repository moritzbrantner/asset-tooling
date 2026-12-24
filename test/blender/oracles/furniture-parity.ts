// What the comparisons of furniture share (Table, Chair and Bench, asset-tooling#1358, docs/oracle-parity.md): running Infinigen's own
// generators (furniture_oracle.py) and the one script that measures both sides (furniture_measure.py) in the oracle's
// environment, running a group, and judging a set of measured pieces against the oracle's. A further piece of furniture
// adds its source to furniture_oracle.py and its measures to furniture_measure.py, and tests its own settings. One with
// the chair's seat and back (`seat_and_back` in furniture.py) takes that part of its test from here too: the settings
// that rebuild the seat Infinigen drew (`seatAsDrawn`), what a seed draws for it (`seatDrawnBy`) and the cases that
// show its settings do what they name (`seatSettingCases`).
import os from "node:os";
import assert from "node:assert/strict";
import path from "node:path";
import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { mkdtemp, writeFile } from "node:fs/promises";
import { runGeometryNodeGroup, withWarmGeometryNodes, type GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import { seededUnit } from "../../../src/seeded.ts";
import type { ParityMetric } from "../../oracle-parity.ts";
import { apart, deviation, judgeAgainst, type Measured as Judged } from "./plant-parity.ts";

const PYTHON = path.resolve(import.meta.dirname, "../../../.asset-tooling/infinigen-env/bin/python");
export const oracleMissing = !existsSync(PYTHON) && "the oracle is not installed: bun scripts/fetch-world-sources.ts --infinigen";

export type Values = Record<string, GeometryNodeValue>;
/** What furniture_measure.py says of one piece. */
export type Measured = {
  triangles: number; size: number[]; bottom: number; middle: number[]; mapped: Record<string, boolean>; unassigned: number; metrics: Record<string, number>;
  same?: { points: number; mapped: number | null; triangles: Record<string, [number, number]>; maps?: number | null; lone?: number | null };
  through?: number | null;
};
/** What furniture_oracle.py says of one piece: its slots' materials, and the numbers its generator handed each part's builder. */
export type Drawn = { materials: (string | null)[]; drawn: Record<string, Record<string, number | boolean | number[]>> };
/**
 * `subdivided`: the mesh Infinigen renders, not the one it hands over; as a number, after that many steps of its subdivision.
 * `unrounded`: a chair or a bench without the bevels on its seat and back. `draws`: only what the generator draws, nothing built.
 */
export type OracleJob = { name: string; source: "table" | "chair" | "bench" | "sofa"; seed: number; values?: Record<string, unknown>; subdivided?: boolean | number; unrounded?: boolean; draws?: boolean };
/** Which material slots are which part: by index for the oracle's .npz, by material name for a run's .glb. */
export type Parts = Record<string, (string | number)[]>;
/**
 * `sameWithin`: also judge the UVs by themselves, each corner's against those of the other mesh's corners within that
 * many metres of its place (`same.maps`, and `same.lone` for the corners with none there). `sameMapShift`: metres to
 * slide the first mesh's UVs by before the two are compared, for a control. `through`: also say how far what a piece
 * with a seat stands on rises above the seat's upper face (`Measured.through`).
 */
export type MeasureJob = { name: string; kind: "table" | "chair" | "bench" | "sofa"; parts: Parts; without?: string[]; same?: string; sameParts?: Parts; sameShift?: number[]; sameWithin?: number; sameMapShift?: number[]; through?: boolean } & ({ mesh: string } | { control: "box"; size: number[] });

// Named as URLs so that a change to either script runs the tests that use it (scripts/source-closure.ts).
const ORACLE = new URL("./furniture_oracle.py", import.meta.url), MEASURE = new URL("./furniture_measure.py", import.meta.url);
let files = 0;
async function python(directory: string, script: URL, jobs: unknown, ...args: string[]) {
  const file = path.join(directory, `jobs-${(files += 1)}.json`);
  await writeFile(file, JSON.stringify(jobs));
  return JSON.parse((await promisify(execFile)(PYTHON, ["-I", fileURLToPath(script), file, ...args], { maxBuffer: 1 << 28 })).stdout) as Record<string, unknown>;
}

/** Runs Infinigen's generators: `<directory>/<name>.npz` for every job. Returns each one's material names and what it drew. */
export const runOracle = (directory: string, jobs: OracleJob[]) => python(directory, ORACLE, jobs, directory) as Promise<Record<string, Drawn>>;
export const measureFurniture = (directory: string, jobs: MeasureJob[]) => python(directory, MEASURE, jobs) as Promise<Record<string, Measured>>;

/**
 * Judges sets of pieces against the `oracle`'s, whose piece i is of case i % `cases` (a size, say), as plant-parity.ts
 * judges plants: every measure is one metric, how far a set's values are from the oracle's as distributions, and its
 * limit the distance that 99 of 100 random picks of `count` of the oracle's pieces keep to its other ones. `names` are
 * the measures to judge by, all of them if not given.
 */
export const judgeFurniture = (oracle: Measured[], cases: number, count: number, names?: string[]): ((mine: Measured[]) => ParityMetric[]) => {
  // The judge reads a piece's `metrics` and nothing else of it.
  const judge = judgeAgainst(oracle as unknown as Judged[], cases, count, names);
  return (mine) => judge(mine as unknown as Judged[]);
};

/**
 * Judges what a group draws over many seeds against what the oracle's generator draws for as many, each side as
 * {number: value} per seed (`draws` of an OracleJob, and the group's own reckoning). Two dozen built pieces sample a
 * range; this tests it. Every number is one metric: how far the two samples are apart as distributions, in the
 * oracle's own standard deviations. Its limit is the furthest that any of `rounds` random halves of the oracle's draws
 * is from its other half, so over two dozen numbers a miss by chance stays rare.
 */
export function judgeDraws(oracle: Record<string, number>[], mine: Record<string, number>[], rounds = 400): ParityMetric[] {
  const halves = Array.from({ length: rounds }, (_, round) => {
    const order = oracle.map((_, i) => [seededUnit(1358, round, i), i] as const).sort((a, b) => a[0] - b[0]);
    return new Set(order.slice(0, oracle.length >> 1).map(([, i]) => i));
  });
  return Object.keys(oracle[0]!).map((name) => {
    const all = oracle.map((one) => one[name]!), unit = deviation(all) || 1;
    const limit = Math.max(...halves.map((picked) => apart(all.filter((_, i) => picked.has(i)), all.filter((_, i) => !picked.has(i))))) / unit;
    return { name, value: apart(mine.map((one) => one[name]!), all) / unit, limit, bound: "max" };
  });
}

/** A test file's runs of one group: every run in one temporary directory with its own cache, and `warm` to share a Blender. */
export function runner(group: string) {
  let made: Promise<string> | undefined, runs = 0;
  const work = () => (made ??= mkdtemp(path.join(os.tmpdir(), `${group.toLowerCase().replaceAll(" ", "-")}-test-`)));
  const run = async (values: Values, replay = false) => {
    const directory = await work();
    return (await runGeometryNodeGroup({ schemaVersion: 1, group, values, geometry: {} }, {
      outputDirectory: path.join(directory, `run-${(runs += 1)}`), baseDirectory: directory, cacheDirectory: path.join(directory, "cache"), replay,
    })).outputs.Mesh!;
  };
  const warm = <T>(body: (t: T) => Promise<void>) => async (t: T) => withWarmGeometryNodes(() => body(t), { cacheDirectory: path.join(await work(), "cache") });
  return { work, run, warm };
}

/** Runs `make` once, however often it is asked for. */
export const once = <T>(make: () => Promise<T>) => { let made: Promise<T> | undefined; return () => (made ??= make()); };

/** The normal distribution's share below x deviations (Abramowitz and Stegun 7.1.26, good to seven digits). */
export const below = (x: number) => {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2), tail = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x / 2);
  return x < 0 ? tail / 2 : 1 - tail / 2;
};
/** A number from a bell curve cut off at `least` and `most`, as Infinigen's clip_gaussian draws and furniture.py's `bell` does, at a share `unit` of the way: the curve's inverse by halving. */
export function bell(unit: number, average: number, deviation: number, least: number, most: number) {
  const share = below((least - average) / deviation) + unit * (below((most - average) / deviation) - below((least - average) / deviation));
  let [low, high] = [(least - average) / deviation, (most - average) / deviation];
  for (let step = 0; step < 60; step += 1) [low, high] = below((low + high) / 2) < share ? [(low + high) / 2, high] : [low, (low + high) / 2];
  return average + deviation * (low + high) / 2;
}

/** The numbers one of Infinigen's builders was handed, with the piece's sizes. */
export type Handed = Record<string, number> & { dimensions: number[] };
/**
 * The setting of Chair and of Bench that ends what the seat stands on below the seat's upper face wherever it dips
 * (furniture.py's `under_seat`). On is how the groups ship, by the owner's decision of 2026-12-24
 * (asset-tooling#1384). Off is how Infinigen builds them: every leg and frame ends half the seat's thickness below
 * the seat's corners, and comes up through a thin seat that dips far. So a piece rebuilt from Infinigen's numbers has
 * it off (`seatAsDrawn`), and `underSeat` checks it on.
 */
export const FITTED = "Legs Under Seat";
/**
 * The settings that make a group with the chair's seat and back (Chair, Bench) build the seat Infinigen drew, from the
 * numbers its generator handed `chair_dining_seat_slat_back` or `chair_dining_seat_solid_back`, with its legs ended
 * where Infinigen ends them. What the piece stands on is the piece's own.
 */
export function seatAsDrawn({ drawn }: Drawn): Values {
  const slats = drawn.chair_dining_seat_slat_back, seat = (slats ?? drawn.chair_dining_seat_solid_back)! as Handed;
  const [depth, width, height] = seat.dimensions as [number, number, number], over = seat.back_height! - seat.back_sink!;
  const made: Values = {
    [FITTED]: false,
    Variety: 0, Depth: depth, Width: width, "Seat Height": height, "Seat Thickness": seat.thickness!, "Front Bow": seat.front_bow! / depth, "Rear Bow": seat.back_bow! / depth, "Front Dip": seat.front_dip! / depth,
    "Seat Rounding": seat.seat_round! / seat.thickness!, "Back Height": over, "Back Lean": seat.slant!, "Back Curve": -seat.back_bend! / (0.15 * over),
  };
  if (!slats) return { ...made, Back: 2, "Panel Thickness": seat.back_depth!, "Panel Rise": seat.top_rise!, "Panel Rounding": seat.back_round! / seat.back_depth! };
  return {
    ...made, Back: 1, "Slat Width": seat.slat_width!, "Slat Depth": seat.slat_depth! / seat.slat_width!, "Slat Gap": (seat.gap! - 0.0127) / (width - 0.0127), "Slat Shape": seat.slat_profile_resolution === 24 ? 1 : 2,
    "Rail Height": seat.crest_height!, "Rail Corner": seat.corner_r! / seat.crest_height!, "Rail Edge": seat.crest_depth_r! / seat.slat_depth!,
  };
}

/**
 * What a group with the chair's seat and back draws for a seed at its default settings, for the choices and numbers a
 * mesh shows exactly: the library's seed function on furniture.py's slots (8 the back, 15 a slat's shape, 0 the depth
 * within `depths`, 3 the seat's thickness from its bell curve, 6 the dip, 9 the back's height). A comparison checks it
 * against the pieces it builds, so the draws of many seeds can be counted without building them. `unit` is the seed
 * function for the piece's own slots.
 */
export function seatDrawnBy(seed: number, depths: [number, number]) {
  const unit = (slot: number) => seededUnit(seed, slot, 0);
  const panel = unit(8) > 0.6, depth = depths[0] + (depths[1] - depths[0]) * unit(0);
  return { unit, depth, panel, square: !panel && unit(15) > 2 / 3, thickness: bell(unit(3), 0.06, 0.04, 0.02, 0.2), dip: 0.15 * unit(6) ** 2 * depth, over: 0.35 + 0.2 * unit(9) };
}

export const near = (actual: number, expected: number, within: number, what: string) => assert.ok(Math.abs(actual - expected) <= within, `${what}: ${actual}, expected ${expected} within ${within}`);
export const more = (actual: number, than: number, what: string) => assert.ok(actual > than, `${what}: ${actual} is not more than ${than}`);

/** A seat as thin as a seed's gets that dips as far as a seed's does: on it, what a seat stands on shows with FITTED off. */
export const THIN_AND_DIPPED: Values = { "Seat Thickness": 0.02, "Front Dip": 0.15 };
/** What stays the same of a piece when FITTED shortens what it stands on. */
const UNMOVED = ["triangles", "open", "legs", "stretchers", "height", "seatHeight", "seatDepth", "seatWidth", "seatThickness", "backHeight", "standX", "standY"];

/**
 * Whether what a group's pieces stand on stays below their seats' upper faces (asset-tooling#1384). `built` builds
 * pieces and measures them with `through`: here those of Seed 0 to `seeds` - 1 as the group ships, and those of
 * `shown` with FITTED off as well. On, no piece may have anything above its seat's upper face. Each of `shown` has
 * to have it with the setting off, or the measure would tell nothing, and is the same piece otherwise: as many
 * triangles, closed, its seat and its feet where they were. Returns a line that says how near it came.
 */
export async function underSeat(built: (sets: Record<string, Values>, extra: (name: string) => Partial<MeasureJob>) => Promise<Record<string, Measured>>, seeds: number, shown: number[], pieces: string) {
  const made = await built({
    ...Object.fromEntries(Array.from({ length: seeds }, (_, seed) => [`on-${seed}`, { Seed: seed }])),
    ...Object.fromEntries(shown.map((seed) => [`off-${seed}`, { Seed: seed, [FITTED]: false }])),
  }, () => ({ through: true }));
  const above = (name: string) => {
    const { through } = made[name]!;
    assert.equal(typeof through, "number", `${name} stands on something under a seat`);
    return through as number;
  };
  const on = Array.from({ length: seeds }, (_, seed) => above(`on-${seed}`)), highest = Math.max(...on);
  assert.ok(highest < 0, `with ${FITTED} on, Seed ${on.indexOf(highest)} of ${seeds} ${pieces} has what it stands on ${highest} m above its seat's upper face`);
  for (const seed of shown) {
    more(above(`off-${seed}`), 0.001, `Seed ${seed} with ${FITTED} off: what it stands on shows on its seat`);
    for (const name of UNMOVED) near(made[`on-${seed}`]!.metrics[name]!, made[`off-${seed}`]!.metrics[name]!, 1e-6, `Seed ${seed}: ${name} is the same with ${FITTED} on`);
  }
  const mm = (metres: number) => (metres * 1000).toFixed(1);
  return `${seeds} ${pieces} with ${FITTED} on: the nearest that anything a seat stands on comes to its upper face is ${mm(-highest)} mm below it, at Seed ${on.indexOf(highest)}. `
    + `Off, Seeds ${shown.join(", ")} have it ${shown.map((seed) => mm(above(`off-${seed}`))).join(", ")} mm above; on, ${shown.map((seed) => mm(-on[seed]!)).join(", ")} mm below`;
}

/**
 * Metres a rounded piece's points may be from the oracle's. This is the owner's tolerance of 2026-12-24
 * (asset-tooling#1372) and not a limit taken from the oracle's spread. Infinigen rounds a seat and a back with
 * Blender's Bevel modifier. A node group has only the Bevel node, which puts the points near a rounded corner
 * elsewhere: up to 5.8 mm on a chair, measured. A piece with its edges left sharp still has to miss it
 * (`roundingControls`).
 */
export const ROUNDED_TOLERANCE = 0.006;

/**
 * Metres of surface a rounded piece's UVs may be from the oracle's, each corner's against the oracle's corners within
 * ROUNDED_TOLERANCE of its place. This too is the owner's tolerance of 2026-12-24 (asset-tooling#1388) and not a
 * limit taken from the oracle's spread. The Bevel node and the Bevel modifier map the faces they make differently, so
 * a texture on a rounded strip sits up to 42 mm off Infinigen's on a chair and 39 mm on a bench, measured; the points
 * themselves keep ROUNDED_TOLERANCE. The owner accepted "up to 4 cm" on those two numbers: this is them with a
 * margin of 3 mm and nothing more. A piece with its texture slid along still has to miss it (`roundingControls`).
 */
export const ROUNDED_UV_TOLERANCE = 0.045;

/** Metres a control's texture is slid along U: a third more than the tolerance for a rounded piece's UVs. */
export const TEXTURE_SLIDE = 0.06;

/**
 * What must not pass for a rounded piece with those tolerances, given the settings that rebuild it: the same piece
 * with its edges left sharp, with twice the rounding (half the thickness at most, which the setting allows), and
 * as it should be but for its texture, which `rebuiltJob` slides along.
 */
export const roundingControls = (values: Values): Record<"sharp" | "twice" | "slid", Values> => {
  const doubled = (name: string) => (name in values ? { [name]: Math.min(0.5, 2 * (values[name] as number)) } : {});
  return { sharp: { ...values, Rounded: false }, twice: { ...values, ...doubled("Seat Rounding"), ...doubled("Panel Rounding") }, slid: values };
};

/**
 * What the measuring job of a piece rebuilt from what Infinigen drew adds, by the piece's label (`<label>-<name>`):
 * `plain` is compared as one mesh; every other label is a rounded piece or a control for one, whose UVs are judged
 * by themselves as well, and `slid` has its texture out of place.
 */
export const rebuiltJob = (name: string): Partial<MeasureJob> => ({
  ...(name.startsWith("plain-") ? {} : { sameWithin: ROUNDED_TOLERANCE }), ...(name.startsWith("slid-") ? { sameMapShift: [TEXTURE_SLIDE, 0] } : {}),
});

/** The furthest that the pieces of one label are from the meshes they were measured against: what `same` says of each, at its worst. */
export type Apart = { points: number; mapped: number; maps: number };
export function furthestApart(made: Record<string, Measured>): Record<string, Apart> {
  const furthest: Record<string, Apart> = {};
  for (const [name, { same }] of Object.entries(made)) {
    const so = (furthest[name.split("-")[0]!] ??= { points: 0, mapped: 0, maps: 0 });
    [so.points, so.mapped, so.maps] = [Math.max(so.points, same!.points), Math.max(so.mapped, same!.mapped ?? Infinity), Math.max(so.maps, same!.maps ?? 0)];
  }
  return furthest;
}

/**
 * The numbers that pieces rebuilt from what Infinigen drew are judged by: as built (`plain`) they are the oracle's
 * within `same` metres, UVs included; `rounded` their points keep ROUNDED_TOLERANCE and their UVs
 * ROUNDED_UV_TOLERANCE, each judged by itself.
 */
export const rebuiltMetrics = ({ plain, rounded }: Record<string, Apart>, same: number): ParityMetric[] => [
  { name: "as built: the furthest point from the oracle's (m)", value: plain!.points, limit: same, bound: "max" },
  { name: "as built: the furthest corner and UV from the oracle's (m)", value: plain!.mapped, limit: same, bound: "max" },
  { name: "rounded: the furthest point from the oracle's (m)", value: rounded!.points, limit: ROUNDED_TOLERANCE, bound: "max" },
  { name: "rounded: the furthest UV from the oracle's at its place (m)", value: rounded!.maps, limit: ROUNDED_UV_TOLERANCE, bound: "max" },
];

/**
 * The controls of `roundingControls` have to miss: sharp edges and twice the rounding by their points, which is what
 * is wrong with them, and a slid texture by its UVs alone, with every point where it should be. Returns a line that
 * says how far each is off by either measure (a control's UVs are those of its corners that have one of the oracle's
 * within the tolerance of their place at all).
 */
export function controlsMiss({ sharp, twice, slid }: Record<string, Apart>, pieces: string): string {
  more(sharp!.points, ROUNDED_TOLERANCE, `${pieces} with sharp edges must miss the tolerance for a rounded piece's points`);
  more(twice!.points, ROUNDED_TOLERANCE, `${pieces} with twice the rounding must miss the tolerance for a rounded piece's points`);
  assert.ok(slid!.points <= ROUNDED_TOLERANCE, `${pieces} with a slid texture have their points in place: ${slid!.points}`);
  more(slid!.maps, ROUNDED_UV_TOLERANCE, `${pieces} with a slid texture must miss the tolerance for a rounded piece's UVs`);
  const off = (label: string, { points, maps }: Apart) => `${label}: a point ${(points * 1000).toFixed(1)} mm, a UV ${(maps * 1000).toFixed(1)} mm`;
  return `${pieces} rebuilt wrongly, against ${ROUNDED_TOLERANCE * 1000} mm for points and ${ROUNDED_UV_TOLERANCE * 1000} mm for UVs. ${off("sharp edges", sharp!)}; ${off("twice the rounding", twice!)}; ${off(`the texture slid ${TEXTURE_SLIDE * 1000} mm`, slid!)}`;
}

/**
 * The cases that show the settings of the chair's seat and back do what they name, for a group whose seat is `depth`
 * by `width` at `height` by default: `sets` are settings to build one piece each, on top of the test's own piece (slats
 * of 24 sides, nothing left to the seed, Variety 0, Seed 7, its edges as built), and `check` judges their measures.
 * `flat` has a square seat and an upright back, which the sizes of its parts are read on.
 */
export function seatSettingCases({ depth, width, height }: { depth: number; width: number; height: number }) {
  const flat: Values = { "Front Bow": 0, "Rear Bow": 0, "Front Dip": 0, "Back Lean": 0, "Back Curve": 0 }, panel: Values = { ...flat, Back: 2 };
  const sets: Record<string, Values> = {
    base: {}, flat, twice: { ...flat, Scale: 2 }, deep: { ...flat, Depth: depth + 0.15 }, wide: { ...flat, Width: width + 0.15 }, high: { ...flat, "Seat Height": height + 0.125 }, thick: { ...flat, "Seat Thickness": 0.12 },
    bowed: { ...flat, "Front Bow": 0.2 }, rear: { ...flat, "Rear Bow": 0.2 }, dipped: { ...flat, "Front Dip": 0.1 },
    round: { ...flat, Rounded: true }, rounder: { ...flat, Rounded: true, "Seat Rounding": 0.45 },
    tall: { ...flat, "Back Height": 0.7 }, leaning: { "Back Lean": 0.4, "Back Curve": 0 }, upright: { "Back Lean": 0.1, "Back Curve": 0 }, hollow: { "Back Curve": 1 }, bulged: { "Back Curve": -1 },
    broad: { ...flat, "Slat Width": 0.06 }, shallow: { ...flat, "Slat Depth": 0.4 }, close: { ...flat, "Slat Gap": 0 }, far: { ...flat, "Slat Gap": 1 }, square: { ...flat, "Slat Shape": 2 },
    railed: { ...flat, "Rail Height": 0.12 }, loops: { ...flat, "Rail Corner": 0.4, "Rail Edge": 0.45 },
    panel, slab: { ...panel, "Panel Thickness": 0.09 }, risen: { ...panel, "Panel Rise": 0.1 }, panelRound: { ...panel, Rounded: true }, panelRounder: { ...panel, Rounded: true, "Panel Rounding": 0.45 },
    one: { Subdivision: 1 }, alike: { Seed: 8 }, varied: { Variety: 1 }, variedOther: { Variety: 1, Seed: 8 },
  };
  /** `m` gives a case's measures; `drawnBy` what a seed draws for the seat (`seatDrawnBy`). */
  const check = (m: (name: string) => Record<string, number>, drawnBy: (seed: number) => { thickness: number; dip: number; over: number }) => {
    for (const [name, wanted] of [["seatDepth", depth], ["seatWidth", width], ["seatHeight", height], ["seatThickness", 0.06], ["backHeight", 0.45]] as const) near(m("flat")[name]!, wanted, 1e-5, `${name} by default`);
    for (const name of ["height", "seatDepth", "seatWidth", "seatHeight", "seatThickness", "backHeight"]) near(m("twice")[name]! / m("flat")[name]!, 2, 1e-4, `Scale: ${name}`);
    near(m("deep").seatDepth!, depth + 0.15, 1e-5, "Depth");
    near(m("wide").seatWidth!, width + 0.15, 1e-5, "Width");
    near(m("high").seatHeight!, height + 0.125, 1e-5, "Seat Height");
    near(m("thick").seatThickness!, 0.12, 1e-5, "Seat Thickness");
    // An edge's curve reaches three quarters of the way to its handles.
    near(m("bowed").frontBow!, 0.75 * 0.2 * depth, 1e-4, "Front Bow");
    near(m("rear").rearBow!, 0.75 * 0.2 * depth, 1e-4, "Rear Bow");
    near(m("dipped").seatThickness! - m("flat").seatThickness!, 0.75 * 0.1 * depth, 1e-4, "Front Dip: the middle of the front edge is that much lower");
    assert.deepEqual([m("flat").seatCorner, m("flat").open, m("round").open], [0, 0, 0], "as built, the seat reaches its corners; rounded or not, the piece is closed");
    more(m("round").seatCorner!, 0.01, "Rounded cuts the seat's corners");
    more(m("rounder").seatCorner!, m("round").seatCorner! * 1.4, "Seat Rounding");
    more(m("round").triangles!, m("flat").triangles! * 1.5, "Rounded takes well over half as many triangles again");
    near(m("tall").backHeight!, 0.7, 1e-5, "Back Height");
    near(m("flat").backLean!, 0, 1e-4, "Back Lean 0 is upright");
    more(m("leaning").backLean!, m("upright").backLean! * 3, "Back Lean");
    more(m("base").backBow!, m("hollow").backBow! + 0.02, "Back Curve bows the middle of the back backward");
    more(m("bulged").backBow!, m("base").backBow! + 0.02, "and less than 0 forward");
    near(m("flat").slatWidth!, 0.04219, 1e-4, "Slat Width by default");
    near(m("broad").slatWidth!, 0.06, 1e-4, "Slat Width");
    near(m("flat").slatDepth! / m("flat").slatWidth!, 0.8, 1e-3, "Slat Depth by default");
    near(m("shallow").slatDepth! / m("shallow").slatWidth!, 0.4, 1e-3, "Slat Depth");
    more(m("close").backPieces!, m("flat").backPieces!, "Slat Gap: a smaller gap sets more slats");
    assert.equal(m("far").backPieces, 3, "the widest gap leaves two slats under the rail");
    assert.deepEqual([m("flat").slatTriangles, m("square").slatTriangles], [236, 36], "Slat Shape: 24 sides, or 4");
    near(m("flat").railHeight!, 0.0675, 1e-5, "Rail Height by default");
    near(m("railed").railHeight!, 0.12, 1e-5, "Rail Height");
    // The rail's loops: a corner's as a share of its height, an edge's as a share of the slats' depth.
    near(m("loops").railLoopY! / m("loops").railHeight!, 0.4, 1e-3, "Rail Corner");
    near(m("loops").railLoopX! / m("loops").slatDepth!, 0.45, 1e-3, "Rail Edge");
    assert.deepEqual([m("panel").backPieces, m("panel").slatWidth, m("flat").backPieces! > 2], [1, 0, true], "Back: one panel, or slats under a rail");
    near(m("panel").backDepth!, 0.05, 1e-5, "Panel Thickness by default");
    near(m("slab").backDepth!, 0.09, 1e-5, "Panel Thickness");
    near(m("risen").backHeight! - m("panel").backHeight!, 0.75 * (0.1 - 0.03), 1e-4, "Panel Rise");
    more(m("panelRounder").backCorner!, m("panelRound").backCorner! * 1.2, "Panel Rounding");
    more(m("one").triangles!, m("base").triangles! * 3.5, "Subdivision: about four times the triangles each time");
    // Variety 0 leaves the proportions to the settings, whatever the seed; Variety 1 lets the seed move them.
    for (const name of ["seatDepth", "seatThickness", "backHeight", "backLean", "slatWidth", "girthHigh"]) near(m("alike")[name]!, m("base")[name]!, 1e-6, `Variety 0: ${name}`);
    const moved = ["seatDepth", "seatWidth", "seatThickness", "backHeight", "backLean", "girthHigh"].filter((name) => Math.abs(m("variedOther")[name]! / m("varied")[name]! - 1) > 0.02);
    more(moved.length, 3, `Variety 1: two seeds differ by more than 2 % in ${moved}`);
    // At Variety 1 a piece is what its seed draws: its seat as thick as the bell curve gives, lower in front by three
    // quarters of the dip drawn, and its back as high as drawn.
    for (const [name, seed] of [["varied", 7], ["variedOther", 8]] as const) {
      const { thickness, dip, over } = drawnBy(seed);
      near(m(name).seatThickness!, thickness + 0.75 * dip, 1e-4, `Seed ${seed}: the seat's thickness`);
      near(m(name).backHeight!, over, 1e-4, `Seed ${seed}: the back's height`);
    }
  };
  return { sets, check };
}
