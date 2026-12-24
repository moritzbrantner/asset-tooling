// What the comparisons of small plants share (Plant and Flower, asset-tooling#1329, docs/oracle-parity.md): running
// Infinigen's own generators (plant_oracle.py) and the one script that measures both sides (plant_measure.py) in the
// oracle's environment, and judging a set of measured plants against the oracle's.
import path from "node:path";
import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { writeFile } from "node:fs/promises";
import { seededUnit } from "../../../src/seeded.ts";
import type { ParityMetric } from "../../oracle-parity.ts";

const PYTHON = path.resolve(import.meta.dirname, "../../../.asset-tooling/infinigen-env/bin/python");
export const oracleMissing = !existsSync(PYTHON) && "the oracle is not installed: bun scripts/fetch-world-sources.ts --infinigen";

/** What plant_measure.py says of one plant. */
export type Measured = {
  blades: number; stalks: number; stems: number; bottom: number; foot: number[]; stemBottom: number; size: number[];
  mapped: Record<"blade" | "stalk", boolean | null>; unassigned: number; each: { z: number[]; angle: number[] }; metrics: Record<string, number>;
};
export type OracleJob = { name: string; source: "plant" | "flower"; seed: number; values?: Record<string, number> };
/** Which material slots are which part: by index for the oracle's .npz, by material name for a run's .glb. */
export type Parts = Record<string, (string | number)[]>;
/** `loose`: the stalks carry no blades (a flower's grains). `step`: degrees from one blade to the next round the stem, if not the golden angle. */
export type MeasureJob = { name: string; parts: Parts; loose?: boolean; step?: number } & ({ mesh: string } | { control: "ball" });

// Named as URLs so that a change to either script runs the tests that use it (scripts/source-closure.ts).
const ORACLE = new URL("./plant_oracle.py", import.meta.url), MEASURE = new URL("./plant_measure.py", import.meta.url);
let files = 0;
async function python(directory: string, script: URL, jobs: unknown, ...args: string[]) {
  const file = path.join(directory, `jobs-${(files += 1)}.json`);
  await writeFile(file, JSON.stringify(jobs));
  return JSON.parse((await promisify(execFile)(PYTHON, ["-I", fileURLToPath(script), file, ...args], { maxBuffer: 1 << 28 })).stdout) as Record<string, unknown>;
}

/** Runs Infinigen's generators: `<directory>/<name>.npz` for every job. Returns each one's material names and what it drew. */
export const runOracle = (directory: string, jobs: OracleJob[]) =>
  python(directory, ORACLE, jobs, directory) as Promise<Record<string, { materials: (string | null)[]; drawn: Record<string, number> }>>;
export const measurePlants = (directory: string, jobs: MeasureJob[]) => python(directory, MEASURE, jobs) as Promise<Record<string, Measured>>;

/** How far two samples' distributions are apart: the mean distance between their quantiles (Wasserstein). */
export function apart(a: number[], b: number[]) {
  const [low, high] = [a, b].map((values) => [...values].sort((p, q) => p - q)) as [number[], number[]], steps = 720;
  let sum = 0;
  for (let i = 0; i < steps; i += 1) sum += Math.abs(low[Math.floor(((i + 0.5) / steps) * low.length)]! - high[Math.floor(((i + 0.5) / steps) * high.length)]!);
  return sum / steps;
}
export const deviation = (values: number[]) => { const mean = values.reduce((a, b) => a + b, 0) / values.length; return Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length); };
export const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/**
 * Judges sets of plants against the `oracle`'s, whose plant i is of case i % `cases` (a number of leaves, say). Every
 * measure is one metric: how far a set's values are from the oracle's as distributions, in the oracle's own standard
 * deviations between seeds (in the measure's unit where all the oracle's plants have the same value). Its limit is the
 * distance that 99 of 100 random picks of `count` of the oracle's plants, as many of each case, keep to its other ones.
 * `names` are the measures to judge by, all of them if not given: a flower head has no stem to lean.
 */
export function judgeAgainst(oracle: Measured[], cases: number, count: number, names = Object.keys(oracle[0]!.metrics), rounds = 2000) {
  if (count % cases || oracle.length % cases || count >= oracle.length) throw new Error(`${count} of ${oracle.length} plants do not split into ${cases} cases`);
  for (const name of names) if (!(name in oracle[0]!.metrics)) throw new Error(`${name} is not measured`);
  // The same picks for every measure, so a measure's limit does not move when another one is added.
  const picks = Array.from({ length: rounds }, (_, round) => {
    const picked = new Set<number>();
    for (let at = 0; at < cases; at += 1) {
      const own = oracle.map((_, i) => i).filter((i) => i % cases === at).map((i) => [seededUnit(1329, round, i), i] as const).sort((a, b) => a[0] - b[0]);
      for (const [, i] of own.slice(0, count / cases)) picked.add(i);
    }
    return picked;
  });
  const scales = new Map<string, { all: number[]; unit: number; limit: number }>();
  for (const name of names) {
    const all = oracle.map(({ metrics }) => metrics[name]!), unit = deviation(all) || 1;
    const distances = picks.map((picked) => apart(all.filter((_, i) => picked.has(i)), all.filter((_, i) => !picked.has(i)))).sort((a, b) => a - b);
    scales.set(name, { all, unit, limit: distances[Math.floor(rounds * 0.99)]! / unit });
  }
  return (mine: Measured[]): ParityMetric[] => names.map((name) => {
    const { all, unit, limit } = scales.get(name)!;
    return { name, value: apart(mine.map(({ metrics }) => metrics[name]!), all) / unit, limit, bound: "max" };
  });
}
