// The Cliff group (docs/geometry-nodes.md#cliff) against its oracle, the Infinigen cliff preset run by the pinned A.N.T.
// Landscape add-on, by docs/oracle-parity.md. Both run as producer steps over the same sizes and seeds and are measured
// on their height fields by relief-measure.ts. Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER; the oracle also
// needs `bun scripts/fetch-world-sources.ts`.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { listGeometryNodeGroups, runGeometryNodeGroup, withWarmGeometryNodes, type GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import { worldInputs, worldSources } from "../../../src/world-sources.ts";
import { parityProblems, type KnownGap, type ParityMetric } from "../../oracle-parity.ts";
import { against, drawn, field, mean, measure, report, type Field, type Measure, type Measured } from "./relief-measure.ts";

const ORACLE = "Infinigen Cliff";
const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const oracleMissing = skip || await worldInputs(ORACLE, {}, (await worldSources()).runtime).then(() => false as const, (error: Error) => error.message);
const TIMEOUT = 1_200_000;
const count = (first: number, length: number) => Array.from({ length }, (_, i) => first + i);
/**
 * Two sizes, each with its own seeds: the oracle runs over the 16 `seeds`, the group over the 32 `own`.
 *
 * Eight seeds a side are too few for six measures: drawn from one and the same generator, eight against eight miss a
 * limit about every other time (`against` in relief-measure.ts has the numbers). The first run of this test, eight
 * against eight with the variety judged as terrain.test.ts does, missed two variety limits at 30 m by a twentieth, and
 * 16 against 32 judged that way two others. Over 6,000 seeds the group and the oracle's formula have the same averages
 * and the same spread between seeds, so the judgement was put right and not the group. These seeds were fixed before
 * the first run with them. The group was first looked at on seeds 1 to 4.
 */
const SIZES = [
  { name: "30 m", Width: 30, Height: 8, points: 97, seeds: count(11, 16), own: count(11, 32) },
  { name: "120 m", Width: 120, Height: 45, points: 129, seeds: count(201, 16), own: count(201, 32) },
];
/** The wrong shapes are far off: eight seeds each show it. */
const CONTROL_SEEDS = 8;
type Size = (typeof SIZES)[number];
/** What tells a cliff: its heights, slopes and roughness, the rise from front to back, the level ground and top, and where the face stands. */
const MEASURES: readonly Measure[] = ["heights", "slopes", "roughness", "rows", "level", "face"];
/** Numbers over their limit, each with the issue that closes it (docs/oracle-parity.md). */
const GAPS: KnownGap[] = [];

const once = <T>(make: () => Promise<T>) => { let made: Promise<T> | undefined; return () => (made ??= make()); };
const work = once(() => mkdtemp(path.join(os.tmpdir(), "cliff-test-")));
let runs = 0;
async function run(group: string, values: Record<string, GeometryNodeValue>, replay = false) {
  const result = await runGeometryNodeGroup({ schemaVersion: 1, group, values, geometry: {} }, {
    outputDirectory: path.join(await work(), `run-${(runs += 1)}`), baseDirectory: await work(), cacheDirectory: path.join(await work(), "cache"), replay,
  });
  return result.outputs.Mesh!;
}

/** Runs a test's steps on warm Blenders: a run here is light, and most of a cold one is Blender starting twice. */
const warm = (body: () => Promise<void>) => async () => withWarmGeometryNodes(body, { cacheDirectory: path.join(await work(), "cache"), workers: 4 });

const fields = (name: string, size: Size, values: Record<string, GeometryNodeValue>, seeds = size.seeds) =>
  Promise.all(seeds.map(async (Seed) => field((await run(name, { Seed, Width: size.Width, Height: size.Height, ...values })).glb.path)));
const measured = (made: Field[], size: Size) => made.map((one) => measure(one, size.Height));
const tool = async (preset: string, size: Size, seeds = size.seeds) => measured(await fields(preset, size, { Resolution: size.points }, seeds), size);
const oracles = SIZES.map((size) => once(() => tool(ORACLE, size)));
const sheet = (size: Size) => ({ Depth: size.Width, Detail: size.Width / (size.points - 1) });
const node = (size: Size, values: Record<string, GeometryNodeValue> = {}, seeds = size.seeds) => fields("Cliff", size, { ...sheet(size), ...values }, seeds);
const mine = SIZES.map((size) => once(() => node(size, {}, size.own)));

test("Cliff is listed and is within the Infinigen cliff's own spread at two sizes", { skip: oracleMissing, timeout: TIMEOUT }, warm(async () => {
  const listed = (await listGeometryNodeGroups({ cacheDirectory: path.join(await work(), "cache") })).groups.find(({ name }) => name === "Cliff");
  assert.deepEqual([listed?.family, listed?.supported, listed?.diagnostics], ["cliffs", true, []]);
  const metrics: ParityMetric[] = [];
  for (const [index, size] of SIZES.entries()) {
    const oracle = await oracles[index]!();
    metrics.push(...against(measured(await mine[index]!(), size), oracle, size.name, MEASURES));
  }
  report("Cliff", metrics);
  assert.deepEqual(parityProblems(metrics, GAPS), []);
}));

test("a flat plane, a dome, a smooth slope, a cliff turned round, other reliefs and wrong settings miss the limits", { skip: oracleMissing, timeout: TIMEOUT }, warm(async () => {
  const size = SIZES[0]!, oracle = await oracles[0]!(), own = await mine[0]!(), some = size.seeds.slice(0, CONTROL_SEEDS);
  const each = (height: (x: number, y: number, seed: number) => number) => measured(some.map((seed) => drawn(size.points, size.Width, (x, y) => height(x, y, seed))), size);
  const controls: [string, Measured[], readonly Measure[]][] = [
    ["a flat plane", each(() => 0), MEASURES],
    ["a dome", each((x, y) => size.Height * Math.sqrt(Math.max(0, 1 - (2 * x - 1) ** 2 - (2 * y - 1) ** 2))), ["heights", "roughness", "rows", "level", "face"]],
    // The cliff's own wave and cuts without its cracks, a little further forward or back with each seed.
    ["a smooth slope", each((_, y, seed) => size.Height * Math.min(1, Math.max(0, (0.5 - 0.5 * Math.sin(Math.PI * (y - 1.38 - 0.02 * (seed % 8))) - 1 / 12) * 1.44))), ["slopes", "roughness"]],
    ["a cliff turned round", measured(own.map((made) => ({ ...made, rows: made.rows.toReversed() })), size), ["rows", "face"]],
    ["Terrain", measured(await fields("Terrain", size, sheet(size), some), size), ["heights", "rows", "level", "face"]],
    ["the mountain preset", await tool("Infinigen Mountain", size, some), ["heights", "rows", "level", "face"]],
    ["the mesa preset", await tool("Infinigen Mesa", size, some), ["heights", "slopes", "rows", "level"]],
    ["no distortion", measured(await node(size, { Distortion: 0 }, some), size), ["slopes", "roughness"]],
    ["one octave", measured(await node(size, { Octaves: 1 }, some), size), ["roughness"]],
    ["four times the features", measured(await node(size, { Features: 4 }, some), size), ["roughness"]],
  ];
  for (const [name, control, missed] of controls) {
    const metrics = against(control, oracle, size.name, MEASURES);
    report(name, metrics);
    const problems = parityProblems(metrics);
    for (const measure of missed) assert.ok(problems.some((problem) => problem.startsWith(`${size.name} ${measure} off`)), `${name} misses the ${measure}: ${problems.join("; ")}`);
  }
  // A cliff that pays no heed to its seed is right on average and misses every variety.
  const same = parityProblems(against(measured(some.map(() => own[0]!), size), oracle, size.name, MEASURES));
  for (const measure of MEASURES) assert.ok(same.some((problem) => problem.startsWith(`${size.name} ${measure} variety`)), `one cliff for every seed misses the variety of the ${measure}: ${same.join("; ")}`);
}));

test("the same seed gives the same bytes, another seed another cliff", { skip, timeout: TIMEOUT }, async () => {
  const values = { Seed: 7, Detail: 0.5 }, [first, again, other] = await Promise.all([run("Cliff", values), run("Cliff", values, true), run("Cliff", { ...values, Seed: 8 })]);
  assert.equal(again.glb.sha256, first.glb.sha256);
  assert.equal(again.sidecar.sha256, first.sidecar.sha256);
  const materials = (await new NodeIO().readBinary(new Uint8Array(await readFile(first.glb.path)))).getRoot().listMaterials();
  assert.deepEqual(materials.map((made) => [made.getName(), made.getBaseColorFactor().map((v) => Math.round(v * 1000) / 1000)]), [["Cliff", [0.295, 0.275, 0.235, 1]]], "one plain stone colour");
  const [a, b] = await Promise.all([field(first.glb.path), field(other.glb.path)]);
  const moved = mean(a.rows.flatMap((row, y) => row.map((h, x) => Math.abs(h - b.rows[y]![x]!))));
  assert.ok(moved > 0.3, `the ground moved ${moved} m on average`);
});

test("every setting does what it names", { skip, timeout: TIMEOUT }, async () => {
  const base = { Seed: 11, Width: 40, Depth: 24, Height: 9, Detail: 0.5 };
  const made = async (values: Record<string, GeometryNodeValue> = {}) => field((await run("Cliff", { ...base, ...values })).glb.path);
  const [plain, coarse, smooth, open, uncut, single, twice] = await Promise.all([
    made(), made({ Detail: 2 }), made({ Distortion: 0 }), made({ Foot: 0 }), made({ Plateau: 1 }), made({ Octaves: 1 }), made({ Width: 80, Features: 2 }),
  ]);
  for (const [name, { rows, up, width, depth }] of Object.entries({ plain, coarse, smooth, open, uncut, single })) {
    const heights = rows.flat();
    assert.ok(Math.abs(width - 40) < 1e-3 && Math.abs(depth - 24) < 1e-3, `${name}: ${width} by ${depth} m`);
    assert.ok(Math.abs(Math.min(...heights)) < 1e-3 && Math.abs(Math.max(...heights) - 9) < 1e-3, `${name} fits its height`);
    assert.ok(up, `${name} faces the sky`);
  }
  assert.deepEqual([plain.rows.length, plain.rows[0]!.length, coarse.rows.length, coarse.rows[0]!.length], [49, 81, 13, 21], "Detail sets the points");
  // The ground rises from the front to the back.
  assert.ok(mean(plain.rows[0]!) < 0.01 && mean(plain.rows.at(-1)!) > 8.99, `from ${mean(plain.rows[0]!)} m in front to ${mean(plain.rows.at(-1)!)} m behind`);
  const uneven = ({ rows }: Field) => Math.max(...rows.map((row) => Math.max(...row) - Math.min(...row)));
  assert.ok(uneven(smooth) < 1e-3 && uneven(plain) > 3, `without distortion every row is level: ${uneven(smooth)} m, with it ${uneven(plain)} m`);
  // The share of the sheet that lies exactly on the ground, and exactly at the top.
  const level = ({ rows }: Field) => [rows.flat().filter((h) => h < 1e-3).length, rows.flat().filter((h) => h > 9 - 1e-3).length].map((points) => points / rows.flat().length) as [number, number];
  assert.ok(level(plain)[0] > 0.2 && level(open)[0] < 0.01, `level ground: ${level(plain)[0]} of the sheet, ${level(open)[0]} without a foot`);
  assert.ok(level(plain)[1] > 0.2 && level(uncut)[1] < 0.01, `level top: ${level(plain)[1]} of the sheet, ${level(uncut)[1]} uncut`);
  const fine = (made: Field) => measure(made, 9).roughness[0]!;
  assert.ok(fine(single) < fine(plain) - 1, `one octave is smoother at the finest distance: ${fine(single)} against ${fine(plain)}`);
  // Twice the width with twice the features carries on the same cliff: its middle is the narrower one.
  const middle = twice.rows.map((row) => row.slice(40, 121));
  const apart = Math.max(...plain.rows.flatMap((row, y) => row.map((h, x) => Math.abs(h - middle[y]![x]!))));
  assert.ok(twice.rows[0]!.length === 161 && apart < 1e-3, `the middle of the wider cliff is ${apart} m off`);
  // Flat facets each keep corners of their own in the file. Shaded smooth, a point is written once.
  const corners = async (values: Record<string, GeometryNodeValue>) => {
    const document = await new NodeIO().readBinary(new Uint8Array(await readFile((await run("Cliff", { ...base, ...values })).glb.path)));
    return document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives()).reduce((sum, primitive) => sum + primitive.getAttribute("POSITION")!.getCount(), 0);
  };
  const [flat, shaded] = await Promise.all([corners({}), corners({ Smooth: true })]);
  assert.ok(shaded === 49 * 81 && flat > 2 * shaded, `${flat} corners with flat facets, ${shaded} shaded smooth`);
});
