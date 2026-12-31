// The Boulder group (asset-tooling#1246, docs/oracle-parity.md) against Infinigen's own boulder_rock_rand: both make
// boulders of the same sizes, boulder_measure.py measures both, and the limits come from the oracle's seeds. Runs with
// BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER; the comparison also needs `bun scripts/fetch-world-sources.ts --infinigen`.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { listGeometryNodeGroups, runGeometryNodeGroup, type GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import { seededUnit } from "../../../src/seeded.ts";
import { parityProblems, type ParityMetric } from "../../oracle-parity.ts";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const PYTHON = path.join(ROOT, ".asset-tooling/infinigen-env/bin/python"), SOURCES = path.join(ROOT, ".asset-tooling/world-sources");
const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const oracleMissing = !(existsSync(PYTHON) && existsSync(path.join(SOURCES, "ant_noise.py")))
  && "the oracle is not installed: bun scripts/fetch-world-sources.ts --infinigen";
const TIMEOUT = 1_200_000;
/** Width, depth and height within the range boulder_rock_rand draws from, at three scales. */
const SIZES = [[2, 1.5, 1.08], [3, 1.8, 1.5], [1, 0.9, 0.5]] as const;
// The group was shaped on seeds 0 to 23. These are others.
const FIRST_SEED = 2000, ORACLE_SEEDS = 36, SEEDS = 12;

type Measured = { dimensions: number[]; bottom: number; openEdges: number; parts: number; outward: boolean; metrics: Record<string, number> };

let workPromise: Promise<string> | undefined;
const work = () => (workPromise ??= mkdtemp(path.join(os.tmpdir(), "boulder-test-")));
let runs = 0;
async function boulder(values: Record<string, GeometryNodeValue>, replay = false) {
  const directory = await work();
  const result = await runGeometryNodeGroup({ schemaVersion: 1, group: "Boulder", values, geometry: {} }, {
    outputDirectory: path.join(directory, `run-${(runs += 1)}`), baseDirectory: directory, cacheDirectory: path.join(directory, "cache"), replay,
  });
  return result.outputs.Mesh!;
}
const settings = (index: number) => {
  const [Width, Depth, Height] = SIZES[index % SIZES.length]!;
  return { Seed: FIRST_SEED + index, Width, Depth, Height, Detail: Width / 100 };
};
// Relative URLs, which scripts/source-closure.ts follows: a change to one of them runs this test.
const MEASURE = new URL("./boulder_measure.py", import.meta.url), ORACLE = new URL("./boulder_oracle.py", import.meta.url);
const python = async (script: URL, ...args: string[]) =>
  (await promisify(execFile)(PYTHON, ["-I", fileURLToPath(script), ...args], { maxBuffer: 1 << 26 })).stdout;

/** How far two samples' distributions are apart: the mean distance between their quantiles (Wasserstein). */
function apart(a: number[], b: number[]) {
  const [low, high] = [a, b].map((values) => [...values].sort((p, q) => p - q)) as [number[], number[]], steps = 720;
  let sum = 0;
  for (let i = 0; i < steps; i += 1) sum += Math.abs(low[Math.floor(((i + 0.5) / steps) * low.length)]! - high[Math.floor(((i + 0.5) / steps) * high.length)]!);
  return sum / steps;
}
/** The distance that 99 of 100 random picks of `count` of the oracle's boulders keep to its other ones. */
function ownSpread(values: number[], count: number) {
  const distances = Array.from({ length: 2000 }, (_, round) => {
    const order = values.map((value, i) => [seededUnit(1246, round, i), value] as const).sort((a, b) => a[0] - b[0]).map(([, value]) => value);
    return apart(order.slice(0, count), order.slice(count));
  }).sort((a, b) => a - b);
  return distances[Math.floor(distances.length * 0.99)]!;
}

/** Positions welded by place, and how often each edge is used. */
async function mesh(glb: string) {
  const document = await new NodeIO().readBinary(new Uint8Array(await readFile(glb)));
  const ids = new Map<string, number>(), points: number[][] = [], faces: number[][] = [];
  for (const primitive of document.getRoot().listMeshes().flatMap((made) => made.listPrimitives())) {
    const position = primitive.getAttribute("POSITION")!, index = primitive.getIndices()!.getArray()!;
    const own = Array.from({ length: position.getCount() }, (_, i) => {
      const point = position.getElement(i, []), key = point.join();
      return ids.get(key) ?? (ids.set(key, points.length), points.push(point) - 1);
    });
    for (let i = 0; i < index.length; i += 3) faces.push([own[index[i]!]!, own[index[i + 1]!]!, own[index[i + 2]!]!]);
  }
  const edges = new Map<string, number>();
  for (const face of faces) face.forEach((from, k) => { const key = `${from},${face[(k + 1) % 3]}`; edges.set(key, (edges.get(key) ?? 0) + 1); });
  // Closed and turned one way: every edge is walked once in each direction.
  const open = [...edges].filter(([key, count]) => count !== 1 || edges.get(key.split(",").reverse().join()) !== 1).length;
  const low = [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k]!))), high = [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k]!)));
  return { points, faces, open, low, high };
}

test("a boulder is listed, closed and fits its size on the ground, from coarse to fine", { skip, timeout: TIMEOUT }, async () => {
  const listed = (await listGeometryNodeGroups({ cacheDirectory: path.join(await work(), "cache") })).groups.find(({ name }) => name === "Boulder");
  assert.deepEqual([listed?.family, listed?.supported, listed?.diagnostics], ["boulders", true, []]);
  const cases = [{ ...settings(0), Detail: 0.2 }, settings(1), { ...settings(2), Roughness: 2, Bowls: 2 }, { Seed: 7, Width: 0.3, Depth: 0.2, Height: 0.6, Detail: 0.01 }];
  const made = await Promise.all(cases.map(async (values) => mesh((await boulder(values)).glb.path)));
  for (const [i, { open, low, high, faces }] of made.entries()) {
    const { Width, Depth, Height, Detail } = cases[i]!, name = `case ${i}`;
    assert.equal(open, 0, `${name}: open edges`);
    [[0, Width, -Width / 2], [1, Height, 0], [2, Depth, -Depth / 2]].forEach(([axis, size, from]) => {
      assert.ok(Math.abs(high[axis!]! - low[axis!]! - size!) < size! * 1e-4, `${name}: ${high[axis!]! - low[axis!]!} along ${axis}, not ${size}`);
      assert.ok(Math.abs(low[axis!]! - from!) < size! * 1e-4, `${name}: starts at ${low[axis!]} along ${axis}`);
    });
    const side = Math.floor((Math.max(Width, Depth, Height) * Math.PI) / 4 / Detail);
    assert.ok(Math.abs(faces.length / 12 / side ** 2 - 1) < 0.35, `${name}: ${faces.length} triangles for ${side} along an edge`);
  }
});

test("the same seed gives the same bytes, another seed another boulder", { skip, timeout: TIMEOUT }, async () => {
  const [first, again, other] = await Promise.all([boulder(settings(0)), boulder(settings(0), true), boulder({ ...settings(0), Seed: 5 })]);
  assert.equal(again.glb.sha256, first.glb.sha256);
  assert.equal(again.sidecar.sha256, first.sidecar.sha256);
  const materials = (await new NodeIO().readBinary(new Uint8Array(await readFile(first.glb.path)))).getRoot().listMaterials();
  assert.deepEqual(materials.map((made) => [made.getName(), made.getBaseColorFactor().map((v) => Math.round(v * 1000) / 1000)]), [["Boulder", [0.295, 0.275, 0.235, 1]]], "one plain stone colour");
  const [a, b] = await Promise.all([mesh(first.glb.path), mesh(other.glb.path)]);
  assert.equal(a.points.length, b.points.length);
  const moved = a.points.reduce((sum, p, i) => sum + Math.hypot(...p.map((v, k) => v - b.points[i]![k]!)), 0) / a.points.length;
  assert.ok(moved > 0.05, `the surface moved ${moved} m on average`);
});

test("boulders are as Infinigen's own: proportions, volume, roughness by scale and facet angles", { skip: skip || oracleMissing, timeout: TIMEOUT }, async (t) => {
  const directory = await work(), file = (name: string) => path.join(directory, name);
  const oracle = Array.from({ length: ORACLE_SEEDS }, (_, i) => {
    const { Seed, Width, Depth, Height, Detail } = settings(i);
    return { name: `oracle-${i}`, preset: "boulder_rock_rand", seed: Seed, dimensions: [Width, Depth, Height], resolution: Detail };
  });
  await writeFile(file("oracle.json"), JSON.stringify(oracle));
  const own = (label: string, count: number, extra: Record<string, number> = {}) => Promise.all(Array.from({ length: count }, async (_, i) =>
    ({ name: `${label}-${i}`, mesh: (await boulder({ ...settings(i), ...extra })).glb.path })));
  const [ours, smooth] = await Promise.all([own("ours", SEEDS), own("smooth", 6, { Roughness: 0 }), python(ORACLE, SOURCES, file("oracle.json"), directory)]);
  const controls = ["sphere", "box"].flatMap((control) => SIZES.map((dimensions, i) => ({ name: `${control}-${i}`, control, dimensions })));
  await writeFile(file("measure.json"), JSON.stringify([...oracle.map(({ name }) => ({ name, mesh: file(`${name}.npz`) })), ...ours, ...smooth, ...controls]));
  const measured = JSON.parse(await python(MEASURE, file("measure.json"))) as Record<string, Measured>;
  const of = (label: string) => Object.entries(measured).filter(([name]) => name.startsWith(`${label}-`)).map(([, value]) => value);

  for (const [name, { openEdges, parts, outward, dimensions, bottom }] of Object.entries(measured)) {
    if (name.startsWith("box") || name.startsWith("sphere")) continue;
    const size = SIZES[Number(name.split("-")[1]) % SIZES.length]!;
    assert.ok(openEdges === 0 && parts === 1 && outward, `${name}: ${openEdges} open edges, ${parts} parts`);
    assert.ok(size.every((want, k) => Math.abs(dimensions[k]! - want) < want * 1e-3) && Math.abs(bottom) < 1e-3, `${name}: ${dimensions} from ${bottom}`);
  }

  const reference = of("oracle"), names = Object.keys(reference[0]!.metrics), values = (set: Measured[], name: string) => set.map(({ metrics }) => metrics[name]!);
  const deviation = (set: number[]) => { const mean = set.reduce((a, b) => a + b) / set.length; return Math.sqrt(set.reduce((a, b) => a + (b - mean) ** 2, 0) / set.length); };
  const limits = Object.fromEntries(names.map((name) => { const all = values(reference, name); return [name, ownSpread(all, SEEDS) / deviation(all)]; }));
  /** Distances in the oracle's own standard deviations between seeds. */
  const judge = (label: string): ParityMetric[] => names.map((name) => {
    const all = values(reference, name);
    return { name, value: apart(values(of(label), name), all) / deviation(all), limit: limits[name]!, bound: "max" };
  });
  const sets = Object.fromEntries(["ours", "smooth", "sphere", "box"].map((label) => [label, judge(label)]));
  const average = (set: number[]) => set.reduce((a, b) => a + b) / set.length;
  for (const [i, name] of names.entries()) {
    t.diagnostic(`${name}: oracle ${average(values(reference, name)).toFixed(4)}, ours ${average(values(of("ours"), name)).toFixed(4)}; off by ${sets.ours![i]!.value.toFixed(2)}, limit ${limits[name]!.toFixed(2)}; `
      + ["smooth", "sphere", "box"].map((label) => `${label} ${sets[label]![i]!.value.toFixed(2)}`).join(", "));
  }
  assert.deepEqual(parityProblems(sets.ours!), []);
  const missed = (label: string) => sets[label]!.filter(({ value, limit }) => value > limit).map(({ name }) => name);
  for (const [label, expected] of Object.entries({ sphere: ["fill", "hull", "rough0.04", "bend50"], box: ["fill", "hull", "bend50"], smooth: ["hull", "rough0.04", "bend50"] })) {
    assert.deepEqual(expected.filter((name) => !missed(label).includes(name)), [], `${label} must miss`);
  }
});
