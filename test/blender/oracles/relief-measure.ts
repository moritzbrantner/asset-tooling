// Relief sheets as height fields, and how a set of them is judged against an oracle's own seeds (docs/oracle-parity.md).
// Shared by the comparisons of the sheet groups in adapters/blender/geometry_nodes/cliffs.py with their sources: a test
// picks the measures that tell its landform, and adds its own curve to `MEASURES` when none here does.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import type { ParityMetric } from "../../oracle-parity.ts";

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

/**
 * What a relief is measured by, a curve each. Heights are shares of `height`, places shares of the side.
 * - `heights`: quantiles of the height.
 * - `slopes`: quantiles of rise over run.
 * - `roughness`: log2 of the RMS second difference of the heights at five distances, along both sides.
 * - `rows`, `columns`: the mean height of 16 bands from front to back, and from left to right.
 * - `level`: the share of the ground at the lowest height, and at the highest.
 * - `face`: quantiles over the columns of where the ground first reaches half the height, from the front. A column
 *   that never does counts as 1.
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
  return {
    heights: quantiles(flat.map((h) => h / height), 20),
    slopes: quantiles(slopes, 20),
    roughness,
    rows: bands(rows.map((row) => mean(row) / height), 16),
    columns: bands(Array.from({ length: wide }, (_, x) => mean(rows.map((row) => row[x]!)) / height), 16),
    level: [flat.filter((h) => h < low + LEVEL * height).length / flat.length, flat.filter((h) => h > high - LEVEL * height).length / flat.length],
    face: quantiles(face, 10),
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
