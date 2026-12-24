// What the comparisons of furniture share (Table and Chair, asset-tooling#1358, docs/oracle-parity.md): running Infinigen's own
// generators (furniture_oracle.py) and the one script that measures both sides (furniture_measure.py) in the oracle's
// environment, running a group, and judging a set of measured pieces against the oracle's. A further piece of furniture
// adds its source to furniture_oracle.py and its measures to furniture_measure.py, and tests its own settings.
import os from "node:os";
import path from "node:path";
import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { mkdtemp, writeFile } from "node:fs/promises";
import { runGeometryNodeGroup, withWarmGeometryNodes, type GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import type { ParityMetric } from "../../oracle-parity.ts";
import { judgeAgainst, type Measured as Judged } from "./plant-parity.ts";

const PYTHON = path.resolve(import.meta.dirname, "../../../.asset-tooling/infinigen-env/bin/python");
export const oracleMissing = !existsSync(PYTHON) && "the oracle is not installed: bun scripts/fetch-world-sources.ts --infinigen";

export type Values = Record<string, GeometryNodeValue>;
/** What furniture_measure.py says of one piece. */
export type Measured = {
  triangles: number; size: number[]; bottom: number; middle: number[]; mapped: Record<string, boolean>; unassigned: number; metrics: Record<string, number>;
  same?: { points: number; mapped: number | null; triangles: Record<string, [number, number]> };
};
/** What furniture_oracle.py says of one piece: its slots' materials, and the numbers its generator handed each part's builder. */
export type Drawn = { materials: (string | null)[]; drawn: Record<string, Record<string, number | boolean | number[]>> };
/** `subdivided`: the mesh Infinigen renders, not the one it hands over. `unrounded`: a chair without the bevels on its seat and back. */
export type OracleJob = { name: string; source: "table" | "chair" | "bench" | "sofa"; seed: number; values?: Record<string, unknown>; subdivided?: boolean; unrounded?: boolean };
/** Which material slots are which part: by index for the oracle's .npz, by material name for a run's .glb. */
export type Parts = Record<string, (string | number)[]>;
export type MeasureJob = { name: string; kind: "table" | "chair"; parts: Parts; without?: string[]; same?: string; sameParts?: Parts } & ({ mesh: string } | { control: "box"; size: number[] });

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
