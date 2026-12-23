// The Terrain group (asset-tooling#1245) against its oracle, the pinned A.N.T. Landscape add-on's mountain, by
// docs/oracle-parity.md. Both run as producer steps over the same sizes and seeds and are measured here on their height
// fields. Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER; the oracle also needs `bun scripts/fetch-world-sources.ts`.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { runGeometryNodeGroup, type GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import { worldInputs, worldSources } from "../../../src/world-sources.ts";
import { parityProblems, type ParityMetric } from "../../oracle-parity.ts";

const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const oracleMissing = skip || await worldInputs("Infinigen Mountain", {}, (await worldSources()).runtime).then(() => false as const, (error: Error) => error.message);
const TIMEOUT = 1_200_000;
/** Two sizes, each with its own seeds, fixed before the first comparison. */
const SIZES = [
  { name: "30 m", Width: 30, Height: 8, points: 97, seeds: [1, 2, 3, 4, 5, 6, 7, 8] },
  { name: "120 m", Width: 120, Height: 45, points: 129, seeds: [101, 102, 103, 104, 105, 106, 107, 108] },
];
type Size = (typeof SIZES)[number];

const once = <T>(make: () => Promise<T>) => { let made: Promise<T> | undefined; return () => (made ??= make()); };
const work = once(() => mkdtemp(path.join(os.tmpdir(), "terrain-test-")));
let runs = 0;
async function run(group: string, values: Record<string, GeometryNodeValue>, replay = false) {
  const result = await runGeometryNodeGroup({ schemaVersion: 1, group, values, geometry: {} }, {
    outputDirectory: path.join(await work(), `run-${(runs += 1)}`), baseDirectory: await work(), cacheDirectory: path.join(await work(), "cache"), replay,
  });
  return result.outputs.Mesh!;
}

/** A height field: `rows` of heights in metres, `step` metres apart, `up` when every triangle faces the sky. */
type Field = { rows: number[][]; step: number; up: boolean; width: number; depth: number };
async function field(glb: string): Promise<Field> {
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
  const sorted = [...at.values()].sort((a, b) => (Math.abs(a[2]! - b[2]!) > 1e-3 ? a[2]! - b[2]! : a[0]! - b[0]!));
  const columns = sorted.findIndex((p) => Math.abs(p[2]! - sorted[0]![2]!) > 1e-3), rows: number[][] = [];
  for (let i = 0; i < sorted.length; i += columns) rows.push(sorted.slice(i, i + columns).map((p) => p[1]!));
  assert.ok(columns > 2 && rows.every((row) => row.length === columns), "the mesh is a regular sheet");
  const width = sorted[columns - 1]![0]! - sorted[0]![0]!, depth = sorted.at(-1)![2]! - sorted[0]![2]!;
  return { rows, step: width / (columns - 1), up, width, depth };
}

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const quantiles = (values: number[]) => { const s = [...values].sort((a, b) => a - b); return Array.from({ length: 20 }, (_, i) => s[Math.floor(((i + 0.5) / 20) * s.length)]!); };
const LAGS = [1 / 96, 1 / 48, 1 / 24, 1 / 12, 1 / 6];
/**
 * What a relief is measured by, a curve each: `heights`, quantiles of the height as a share of Height; `slopes`,
 * quantiles of rise over run; `roughness`, log2 of the RMS second difference of the heights at five distances.
 */
function measure({ rows, step }: Field, { Height }: Size) {
  const n = rows.length, slopes: number[] = [];
  for (let y = 0; y + 1 < n; y += 1) for (let x = 0; x + 1 < n; x += 1) slopes.push(Math.hypot(rows[y]![x + 1]! - rows[y]![x]!, rows[y + 1]![x]! - rows[y]![x]!) / step);
  const roughness = LAGS.map((share) => {
    const k = Math.max(1, Math.round(share * (n - 1)));
    let sum = 0, count = 0;
    for (let y = 0; y < n; y += 1) for (let x = k; x + k < n; x += 1) {
      sum += (rows[y]![x - k]! - 2 * rows[y]![x]! + rows[y]![x + k]!) ** 2 + (rows[x - k]![y]! - 2 * rows[x]![y]! + rows[x + k]![y]!) ** 2; count += 2;
    }
    return Math.log2(Math.max(1e-6, Math.sqrt(sum / count) / Height));
  });
  return { heights: quantiles(rows.flat().map((h) => h / Height)), slopes: quantiles(slopes), roughness };
}
type Measured = ReturnType<typeof measure>;
const MEASURES = ["heights", "slopes", "roughness"] as const;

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
 * `mine` against the oracle's seeds. `off`: how far apart the two averages are, at most what the oracle's own halves are.
 * A half has half the seeds, so its average strays √2 times as far, and the limit is divided by that. `variety`: how much
 * the seeds differ from one another, within what those halves give.
 */
function against(mine: Measured[], oracle: Measured[], size: string): ParityMetric[] {
  return MEASURES.flatMap((name) => {
    const [ours, theirs] = [mine, oracle].map((all) => all.map((measured) => measured[name])) as [number[][], number[][]];
    const splits = halves(theirs), varieties = splits.flat().map(variety), own = variety(ours);
    return [
      { name: `${size} ${name} off`, value: apart(average(ours), average(theirs)), limit: Math.max(...splits.map(([a, b]) => apart(average(a), average(b)))) / Math.SQRT2, bound: "max" },
      { name: `${size} ${name} least variety`, value: own, limit: Math.min(...varieties), bound: "min" },
      { name: `${size} ${name} most variety`, value: own, limit: Math.max(...varieties), bound: "max" },
    ] as const;
  });
}

const group = async (name: string, size: Size, values: Record<string, GeometryNodeValue>) =>
  Promise.all(size.seeds.map(async (Seed) => measure(await field((await run(name, { Seed, Width: size.Width, Height: size.Height, ...values })).glb.path), size)));
const tool = (preset: string, size: Size) => group(preset, size, { Resolution: size.points });
const oracles = SIZES.map((size) => once(() => tool("Infinigen Mountain", size)));
const node = (size: Size, values: Record<string, GeometryNodeValue> = {}) => group("Terrain", size, { Depth: size.Width, Detail: size.Width / (size.points - 1), ...values });
const report = (title: string, metrics: ParityMetric[]) => console.log([title, ...metrics.map((m) => `  ${m.name}: ${m.value.toFixed(4)}, ${m.bound === "max" ? "at most" : "at least"} ${m.limit.toFixed(4)}`)].join("\n"));

test("Terrain is within the A.N.T. mountain's own spread at two sizes", { skip: oracleMissing, timeout: TIMEOUT }, async () => {
  const metrics: ParityMetric[] = [];
  for (const [index, size] of SIZES.entries()) {
    const [oracle, mine] = await Promise.all([oracles[index]!(), node(size)]);
    metrics.push(...against(mine, oracle, size.name));
  }
  report("Terrain", metrics);
  assert.deepEqual(parityProblems(metrics), []);
});

test("a flat plane, a sine surface, another preset and wrong settings miss the limits", { skip: oracleMissing, timeout: TIMEOUT }, async () => {
  const size = SIZES[0]!, oracle = await oracles[0]!(), n = size.points, step = size.Width / (n - 1);
  const made = (height: (x: number, y: number, seed: number) => number) => size.seeds.map((seed) =>
    measure({ rows: Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => height(x / (n - 1), y / (n - 1), seed))), step, up: true, width: size.Width, depth: size.Width }, size));
  const wave = (at: number) => Math.sin(at * Math.PI * 4);
  const controls: [string, Measured[], readonly string[]][] = [
    ["a flat plane", made(() => 0), MEASURES],
    ["a sine surface", made((x, y, seed) => size.Height * (0.5 + 0.5 * wave(x + seed / 9) * wave(y + seed / 7))), MEASURES],
    ["the mesa preset", await tool("Infinigen Mesa", size), MEASURES],
    ["the volcano preset", await tool("Infinigen Volcano", size), MEASURES],
    ["three octaves", await node(size, { Octaves: 3 }), ["roughness"]],
    ["twice the features", await node(size, { Features: 4 }), ["slopes", "roughness"]],
  ];
  for (const [name, measured, missed] of controls) {
    const metrics = against(measured, oracle, size.name);
    report(name, metrics);
    const problems = parityProblems(metrics);
    for (const measure of missed) assert.ok(problems.some((problem) => problem.startsWith(`${size.name} ${measure} off`)), `${name} misses the ${measure}: ${problems.join("; ")}`);
  }
});

test("the same seed gives the same bytes, another seed another relief", { skip, timeout: TIMEOUT }, async () => {
  const values = { Seed: 7, Detail: 0.5 }, [first, again, other] = await Promise.all([run("Terrain", values), run("Terrain", values, true), run("Terrain", { ...values, Seed: 8 })]);
  assert.equal(again.glb.sha256, first.glb.sha256);
  assert.equal(again.sidecar.sha256, first.sidecar.sha256);
  const materials = (await new NodeIO().readBinary(new Uint8Array(await readFile(first.glb.path)))).getRoot().listMaterials();
  assert.deepEqual(materials.map((made) => [made.getName(), made.getBaseColorFactor().map((v) => Math.round(v * 1000) / 1000)]), [["Terrain", [0.295, 0.275, 0.235, 1]]], "one plain stone colour");
  const [a, b] = await Promise.all([field(first.glb.path), field(other.glb.path)]);
  const moved = mean(a.rows.flatMap((row, y) => row.map((h, x) => Math.abs(h - b.rows[y]![x]!))));
  assert.ok(moved > 0.4, `the ground moved ${moved} m on average`);
});

test("every setting does what it names", { skip, timeout: TIMEOUT }, async () => {
  const base = { Seed: 11, Width: 40, Depth: 24, Height: 9, Detail: 0.5 };
  const made = async (values: Record<string, GeometryNodeValue> = {}) => field((await run("Terrain", { ...base, ...values })).glb.path);
  const [plain, coarse, open, plateau] = await Promise.all([made(), made({ Detail: 2 }), made({ "Edge Falloff": 0 }), made({ Plateau: 0.4 })]);
  const border = ({ rows }: Field) => [...rows[0]!, ...rows.at(-1)!, ...rows.flatMap((row) => [row[0]!, row.at(-1)!])];
  for (const [name, { rows, up, width, depth }] of Object.entries({ plain, coarse, open, plateau })) {
    const heights = rows.flat();
    assert.ok(Math.abs(width - 40) < 1e-3 && Math.abs(depth - 24) < 1e-3, `${name}: ${width} by ${depth} m`);
    assert.ok(Math.abs(Math.min(...heights)) < 1e-3 && Math.abs(Math.max(...heights) - 9) < 1e-3, `${name} fits its height`);
    assert.ok(up, `${name} faces the sky`);
  }
  assert.deepEqual([plain.rows.length, plain.rows[0]!.length, coarse.rows.length, coarse.rows[0]!.length], [49, 81, 13, 21], "Detail sets the points");
  assert.ok(Math.max(...border(plain)) < 1e-3, "the border is level");
  assert.ok(Math.max(...border(open)) > 2, "open edges are not");
  const top = ({ rows }: Field) => rows.flat().filter((h) => h > 9 - 1e-3).length / rows.flat().length;
  assert.ok(top(plain) < 0.01 && top(plateau) > 0.1, `the plateau covers ${top(plateau)} of the ground`);
});
