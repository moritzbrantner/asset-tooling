// Relief sheets as height fields, how a set of them is judged against an oracle's own seeds (docs/oracle-parity.md), and
// the tests every such comparison has (`reliefOracle`). Shared by the comparisons of the sheet groups in
// adapters/blender/geometry_nodes/cliffs.py and landforms.py with their sources. A further sheet group calls
// `reliefOracle` with its source and the measures that tell its landform, adds a curve to `measure` when none here does,
// and tests its own settings.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { listGeometryNodeGroups, runGeometryNodeGroup, withWarmGeometryNodes, type GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import { worldInputs, worldSources } from "../../../src/world-sources.ts";
import { parityProblems, type KnownGap, type ParityMetric } from "../../oracle-parity.ts";

/**
 * A height field in Blender's frame: `rows[j][i]` is the height in metres at the j-th point along Y, from the front
 * (the least Y) to the back, and the i-th along X. `step` is the metres between points, `up` whether every triangle
 * faces the sky.
 */
export type Field = { rows: number[][]; step: number; up: boolean; width: number; depth: number };

export async function field(glb: string): Promise<Field> {
  const document = await new NodeIO().readBinary(new Uint8Array(await readFile(glb)));
  const at = new Map<string, number[]>();
  let up = true;
  for (const primitive of document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())) {
    const position = primitive.getAttribute("POSITION")!, index = primitive.getIndices()!.getArray()!, point = (i: number) => position.getElement(i, []) as number[];
    for (let i = 0; i < position.getCount(); i += 1) { const p = point(i); at.set(`${p[0]!.toFixed(3)},${p[2]!.toFixed(3)}`, p); }
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [point(index[i]!), point(index[i + 1]!), point(index[i + 2]!)] as [number[], number[], number[]];
      up &&= (b[2]! - a[2]!) * (c[0]! - a[0]!) - (b[0]! - a[0]!) * (c[2]! - a[2]!) > 0;
    }
  }
  // glTF's Z is Blender's -Y: the greatest Z is the front.
  const sorted = [...at.values()].sort((a, b) => (Math.abs(a[2]! - b[2]!) > 1e-3 ? b[2]! - a[2]! : a[0]! - b[0]!));
  const columns = sorted.findIndex((p) => Math.abs(p[2]! - sorted[0]![2]!) > 1e-3), rows: number[][] = [];
  for (let i = 0; i < sorted.length; i += columns) rows.push(sorted.slice(i, i + columns).map((p) => p[1]!));
  assert.ok(columns > 2 && rows.every((row) => row.length === columns), "the mesh is a regular sheet");
  const width = sorted[columns - 1]![0]! - sorted[0]![0]!, depth = sorted[0]![2]! - sorted.at(-1)![2]!;
  return { rows, step: width / (columns - 1), up, width, depth };
}

/** A field of `points` by `points` from a formula: `height(x, y)` in metres for x and y from 0 to 1. */
export function drawn(points: number, width: number, height: (x: number, y: number) => number): Field {
  const rows = Array.from({ length: points }, (_, y) => Array.from({ length: points }, (_, x) => height(x / (points - 1), y / (points - 1))));
  return { rows, step: width / (points - 1), up: true, width, depth: width };
}

export const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const quantiles = (values: number[], count: number) => { const s = [...values].sort((a, b) => a - b); return Array.from({ length: count }, (_, i) => s[Math.floor(((i + 0.5) / count) * s.length)]!); };
/** The mean of each of `count` equal bands of `values`. */
const bands = (values: number[], count: number) => Array.from({ length: count }, (_, i) => mean(values.slice(Math.floor((i * values.length) / count), Math.max(Math.floor(((i + 1) * values.length) / count), Math.floor((i * values.length) / count) + 1))));
const LAGS = [1 / 96, 1 / 48, 1 / 24, 1 / 12, 1 / 6];
/** A height counts as level ground, or as the level top, within this share of the height. */
const LEVEL = 0.005;
/** A channel's cross-section is read at this many distances from its course, each a 24th of the width further out. */
const SECTION = 11;
/** How far a course moves sideways is read over these shares of the depth. */
const SWAYS = [1 / 24, 1 / 12, 1 / 6, 1 / 3];
/** Ground counts as level, and as nearly so, under these rises over run. */
const FLATS = [0.01, 0.03, 0.1, 0.2];
/** A cone is read in this many rings around the middle. */
const RINGS = 12;

/**
 * What a relief is measured by, a curve each. Heights are shares of `height`, places shares of the side.
 * - `heights`: quantiles of the height.
 * - `slopes`: quantiles of rise over run.
 * - `flats`: the share of the ground that rises less than 0.01, 0.03, 0.1 and 0.2 over run: treads and level floors.
 * - `roughness`: log2 of the RMS second difference of the heights at five distances, along both sides.
 * - `rows`, `columns`: the mean height of 16 bands from front to back, and from left to right.
 * - `level`: the share of the ground at the lowest height, and at the highest.
 * - `face`: quantiles over the columns of where the ground first reaches half the height, from the front. A column
 *   that never does counts as 1.
 *
 * A channel that runs from the front to the back is told by its course, which is each row's lowest point:
 * - `bed`: quantiles over the rows of the course's height, so a bed stays low all along.
 * - `section`: the mean height at eleven distances to either side of the course, up to 5/12 of the width, so banks
 *   stand above the bed on both sides.
 * - `course`: quantiles over the rows of where the course lies, from -0.5 at the left to 0.5 at the right.
 * - `sway`: the RMS of how far the course moves sideways over four distances along it, so a course is one line and
 *   not scattered lows.
 *
 * A canyon that runs from the front to the back is told by its two sides:
 * - `edges`: quantiles of the heights along the left and the right edge, so both sides stand at a rim's level.
 * - `floor`: quantiles over the rows of the share of a row that lies under half the height of its lower edge, so
 *   ground lies well below the rims all along.
 *
 * A cone or a crater is told by its rings:
 * - `rings`: the mean height of twelve rings of equal width around the middle, out to the nearer edge.
 */
export function measure({ rows, step }: Field, height: number) {
  const deep = rows.length, wide = rows[0]!.length, slopes: number[] = [], flat = rows.flat();
  for (let y = 0; y + 1 < deep; y += 1) for (let x = 0; x + 1 < wide; x += 1) slopes.push(Math.hypot(rows[y]![x + 1]! - rows[y]![x]!, rows[y + 1]![x]! - rows[y]![x]!) / step);
  const roughness = LAGS.map((share) => {
    let sum = 0, count = 0;
    const kx = Math.max(1, Math.round(share * (wide - 1))), ky = Math.max(1, Math.round(share * (deep - 1)));
    for (let y = 0; y < deep; y += 1) for (let x = kx; x + kx < wide; x += 1) { sum += (rows[y]![x - kx]! - 2 * rows[y]![x]! + rows[y]![x + kx]!) ** 2; count += 1; }
    for (let x = 0; x < wide; x += 1) for (let y = ky; y + ky < deep; y += 1) { sum += (rows[y - ky]![x]! - 2 * rows[y]![x]! + rows[y + ky]![x]!) ** 2; count += 1; }
    return Math.log2(Math.max(1e-6, Math.sqrt(sum / count) / height));
  });
  const low = Math.min(...flat), high = Math.max(...flat);
  const face = Array.from({ length: wide }, (_, x) => { const y = rows.findIndex((row) => row[x]! >= height / 2); return y < 0 ? 1 : y / (deep - 1); });
  const lows = rows.map((row) => Math.min(...row)), course = rows.map((row, y) => row.indexOf(lows[y]!));
  const section = Array.from({ length: SECTION }, (_, j) => {
    const away = Math.round((j / 24) * (wide - 1));
    return mean(rows.flatMap((row, y) => [...new Set([course[y]! - away, course[y]! + away])].filter((x) => x >= 0 && x < wide).map((x) => row[x]! / height)));
  });
  const reach = (Math.min(wide, deep) - 1) / 2, ringed = Array.from({ length: RINGS }, () => [0, 0] as [number, number]);
  for (let y = 0; y < deep; y += 1) for (let x = 0; x < wide; x += 1) {
    const ring = ringed[Math.floor((Math.hypot(x - (wide - 1) / 2, y - (deep - 1) / 2) / reach) * RINGS)];
    if (ring) { ring[0] += rows[y]![x]! / height; ring[1] += 1; }
  }
  const rings = ringed.map(([sum, points]) => sum / Math.max(points, 1));
  const sway = SWAYS.map((share) => {
    const k = Math.max(1, Math.round(share * (deep - 1)));
    return Math.sqrt(mean(course.slice(k).map((x, y) => ((x - course[y]!) / (wide - 1)) ** 2)));
  });
  return {
    heights: quantiles(flat.map((h) => h / height), 20),
    slopes: quantiles(slopes, 20),
    flats: FLATS.map((most) => slopes.filter((slope) => slope < most).length / slopes.length),
    roughness,
    rows: bands(rows.map((row) => mean(row) / height), 16),
    columns: bands(Array.from({ length: wide }, (_, x) => mean(rows.map((row) => row[x]!)) / height), 16),
    level: [flat.filter((h) => h < low + LEVEL * height).length / flat.length, flat.filter((h) => h > high - LEVEL * height).length / flat.length],
    face: quantiles(face, 10),
    bed: quantiles(lows.map((low) => low / height), 10),
    section,
    course: quantiles(course.map((x) => x / (wide - 1) - 0.5), 10),
    sway,
    edges: quantiles(rows.flatMap((row) => [row[0]! / height, row.at(-1)! / height]), 10),
    floor: quantiles(rows.map((row) => row.filter((h) => h < Math.min(row[0]!, row.at(-1)!) / 2).length / wide), 10),
    rings,
  };
}
export type Measured = ReturnType<typeof measure>;
export type Measure = keyof Measured;

const average = (curves: number[][]) => curves[0]!.map((_, i) => mean(curves.map((curve) => curve[i]!)));
const apart = (a: number[], b: number[]) => mean(a.map((v, i) => Math.abs(v - b[i]!)));
const variety = (curves: number[][]) => mean(curves.map((curve) => apart(curve, average(curves)))) * Math.sqrt(curves.length / (curves.length - 1));
/** Every way to split `items` into two halves. */
function halves<T>(items: T[]) {
  const splits: [T[], T[]][] = [];
  for (let bits = 0; bits < 1 << items.length; bits += 2) {
    const one = items.filter((_, i) => (bits >> i) & 1);
    if (one.length * 2 === items.length) splits.push([one, items.filter((_, i) => !((bits >> i) & 1))]);
  }
  return splits;
}

/**
 * `mine` against the oracle's seeds, for each of `measures`, two numbers each, both judged by what two halves of the
 * oracle's own seeds show:
 * - `off`: how far apart the two averages are, at most the furthest that two halves' averages are;
 * - `variety`: how much more or less the seeds differ from one another than the oracle's, as |log2| of the two
 *   varieties' ratio (1 is twice or half as much), at most the largest between two halves.
 *
 * A statistic of n seeds strays as 1/√n. Two halves of the oracle's N seeds therefore differ as √(4/N), and `mine` of M
 * seeds from all of the oracle's as √(1/N + 1/M): both limits are scaled by the one over the other, which is 1/√2 for
 * as many seeds as the oracle's and less for more. More seeds make both judgements surer and neither easier.
 *
 * How often this misses a right copy, and catches a wrong one, was drawn 400 times from the cliff's formula on Blender's
 * own noise (1,200 fields a side, six measures). With 16 seeds of the oracle and 32 of ours a right copy missed an
 * average in 4 of 100 and a variety in 4 of 100; a copy whose seeds differ half or twice as much missed a variety in 98
 * and 96 of 100. With 8 against 8 a right copy missed an average in 22 of 100: too few. Judging variety by the least and
 * the most among the halves, as terrain.test.ts does (asset-tooling#1318), missed a right copy in 12 of 100 at 16
 * against 32.
 */
export function against(mine: Measured[], oracle: Measured[], size: string, measures: readonly Measure[]): ParityMetric[] {
  const closer = Math.sqrt((1 + oracle.length / mine.length) / 4);
  const ratio = (a: number[][], b: number[][]) => Math.abs(Math.log2(Math.max(variety(a), 1e-9) / Math.max(variety(b), 1e-9)));
  return measures.flatMap((name) => {
    const [ours, theirs] = [mine, oracle].map((all) => all.map((measured) => measured[name])) as [number[][], number[][]];
    const splits = halves(theirs);
    return [
      { name: `${size} ${name} off`, value: apart(average(ours), average(theirs)), limit: Math.max(...splits.map(([a, b]) => apart(average(a), average(b)))) * closer, bound: "max" },
      { name: `${size} ${name} variety`, value: ratio(ours, theirs), limit: Math.max(...splits.map(([a, b]) => ratio(a, b))) * closer, bound: "max" },
    ] as const;
  });
}

export const report = (title: string, metrics: ParityMetric[]) =>
  console.log([title, ...metrics.map((m) => `  ${m.name}: ${m.value.toFixed(4)}, ${m.bound === "max" ? "at most" : "at least"} ${m.limit.toFixed(4)}`)].join("\n"));

const count = (first: number, length: number) => Array.from({ length }, (_, i) => first + i);
/**
 * Two sizes, each with its own seeds: the oracle runs over the 16 `seeds`, the group over the 32 `own` (see `against`
 * for why not eight). Fixed before the first run with them.
 */
export const SIZES = [
  { name: "30 m", Width: 30, Height: 8, points: 97, seeds: count(11, 16), own: count(11, 32) },
  { name: "120 m", Width: 120, Height: 45, points: 129, seeds: count(201, 16), own: count(201, 32) },
];
export type Size = (typeof SIZES)[number];
/** A wrong shape is far off: eight seeds show it. */
const CONTROL_SEEDS = 8;
const TIMEOUT = 1_200_000;
/** A shape that has to miss: its name, its seeds measured, and the measures whose averages it has to miss. */
export type Control = [name: string, measured: Measured[], missed: readonly Measure[]];

/**
 * The comparison of the sheet group `group` with its source `oracle` on `measures`: what runs both, and the tests every
 * such group has. A test file calls `compare`, `controls` and `repeatable` and adds its own test of the group's settings.
 */
export async function reliefOracle(group: string, oracle: string, measures: readonly Measure[]) {
  const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
  const oracleMissing = skip || await worldInputs(oracle, {}, (await worldSources()).runtime).then(() => false as const, (error: Error) => error.message);
  const once = <T>(make: () => Promise<T>) => { let made: Promise<T> | undefined; return () => (made ??= make()); };
  const work = once(() => mkdtemp(path.join(os.tmpdir(), `${group.toLowerCase()}-test-`)));
  let runs = 0;
  async function run(name: string, values: Record<string, GeometryNodeValue>, replay = false) {
    const result = await runGeometryNodeGroup({ schemaVersion: 1, group: name, values, geometry: {} }, {
      outputDirectory: path.join(await work(), `run-${(runs += 1)}`), baseDirectory: await work(), cacheDirectory: path.join(await work(), "cache"), replay,
    });
    return result.outputs.Mesh!;
  }
  /** Runs a test's steps on warm Blenders: a run here is light, and most of a cold one is Blender starting twice. */
  const warm = (body: () => Promise<void>) => async () => withWarmGeometryNodes(body, { cacheDirectory: path.join(await work(), "cache"), workers: 4 });
  const fields = (name: string, size: Size, values: Record<string, GeometryNodeValue>, seeds = size.seeds) =>
    Promise.all(seeds.map(async (Seed) => field((await run(name, { Seed, Width: size.Width, Height: size.Height, ...values })).glb.path)));
  const measured = (made: Field[], size: Size) => made.map((one) => measure(one, size.Height));
  /** A source of the same family: it takes a number of points, not a distance between them. */
  const tool = async (preset: string, size: Size, seeds = size.seeds) => measured(await fields(preset, size, { Resolution: size.points }, seeds), size);
  /** The settings that make a group's sheet the source's: square, with as many points. */
  const sheet = (size: Size) => ({ Depth: size.Width, Detail: size.Width / (size.points - 1) });
  const node = (size: Size, values: Record<string, GeometryNodeValue> = {}, seeds = size.seeds) => fields(group, size, { ...sheet(size), ...values }, seeds);
  const oracles = SIZES.map((size) => once(() => tool(oracle, size)));
  const mine = SIZES.map((size) => once(() => node(size, {}, size.own)));

  /** The group is listed in `family`, and every number is within its limit or among `gaps`. */
  function compare(family: string, gaps: readonly KnownGap[]) {
    test(`${group} is listed and is within the ${oracle} source's own spread at two sizes`, { skip: oracleMissing, timeout: TIMEOUT }, warm(async () => {
      const listed = (await listGeometryNodeGroups({ cacheDirectory: path.join(await work(), "cache") })).groups.find(({ name }) => name === group);
      assert.deepEqual([listed?.family, listed?.supported, listed?.diagnostics], [family, true, []]);
      const metrics: ParityMetric[] = [];
      for (const [index, size] of SIZES.entries()) {
        const theirs = await oracles[index]!();
        metrics.push(...against(measured(await mine[index]!(), size), theirs, size.name, measures));
      }
      report(group, metrics);
      assert.deepEqual(parityProblems(metrics, gaps), []);
    }));
  }

  /**
   * Every shape `wrong` gives misses the averages it names at the first size, and the group with one seed's sheet for
   * every seed misses every variety. `wrong` gets the size, its first seeds, `each` (a shape drawn from a formula of x
   * and y from 0 to 1 and the seed) and the group's own sheets.
   */
  function controls(title: string, wrong: (size: Size, some: number[], each: (height: (x: number, y: number, seed: number) => number) => Measured[], own: Field[]) => Promise<Control[]>) {
    test(title, { skip: oracleMissing, timeout: TIMEOUT }, warm(async () => {
      const size = SIZES[0]!, theirs = await oracles[0]!(), own = await mine[0]!(), some = size.seeds.slice(0, CONTROL_SEEDS);
      const each = (height: (x: number, y: number, seed: number) => number) => measured(some.map((seed) => drawn(size.points, size.Width, (x, y) => height(x, y, seed))), size);
      for (const [name, control, missed] of await wrong(size, some, each, own)) {
        const metrics = against(control, theirs, size.name, measures);
        report(name, metrics);
        const problems = parityProblems(metrics);
        for (const one of missed) assert.ok(problems.some((problem) => problem.startsWith(`${size.name} ${one} off`)), `${name} misses the ${one}: ${problems.join("; ")}`);
      }
      const same = parityProblems(against(measured(some.map(() => own[0]!), size), theirs, size.name, measures));
      for (const one of measures) assert.ok(same.some((problem) => problem.startsWith(`${size.name} ${one} variety`)), `one sheet for every seed misses the variety of the ${one}: ${same.join("; ")}`);
    }));
  }

  /**
   * A replay writes the same bytes, the sheet has a plain material for each of `parts` (one stone material named after
   * the group unless given), and another seed moves the ground.
   */
  function repeatable(least: number, parts: [name: string, colour: number[]][] = [[group, [0.295, 0.275, 0.235, 1]]]) {
    test(`the same seed gives the same bytes, another seed another ${group.toLowerCase()}`, { skip, timeout: TIMEOUT }, async () => {
      const values = { Seed: 7, Detail: 0.5 }, [first, again, other] = await Promise.all([run(group, values), run(group, values, true), run(group, { ...values, Seed: 8 })]);
      assert.equal(again.glb.sha256, first.glb.sha256);
      assert.equal(again.sidecar.sha256, first.sidecar.sha256);
      const materials = (await new NodeIO().readBinary(new Uint8Array(await readFile(first.glb.path)))).getRoot().listMaterials();
      assert.deepEqual(materials.map((made) => [made.getName(), made.getBaseColorFactor().map((v) => Math.round(v * 1000) / 1000)]), parts, "one plain colour for each part");
      const [a, b] = await Promise.all([field(first.glb.path), field(other.glb.path)]);
      const moved = mean(a.rows.flatMap((row, y) => row.map((h, x) => Math.abs(h - b.rows[y]![x]!))));
      assert.ok(moved > least, `the ground moved ${moved} m on average`);
    });
  }

  /** How many corners the sheet's file holds: flat facets each keep their own, and shaded smooth a point is written once. */
  async function corners(values: Record<string, GeometryNodeValue>) {
    const document = await new NodeIO().readBinary(new Uint8Array(await readFile((await run(group, values)).glb.path)));
    return document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives()).reduce((sum, primitive) => sum + primitive.getAttribute("POSITION")!.getCount(), 0);
  }

  return { skip, timeout: TIMEOUT, run, fields, measured, tool, sheet, node, compare, controls, repeatable, corners };
}
