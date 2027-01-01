// The Flower group (asset-tooling#1329) against its oracle, Infinigen's own flower, by docs/oracle-parity.md. The source
// "Infinigen Flower" hands the generator a seed and nothing else, so both sides get seeds; plant_measure.py takes both
// apart the same way (petals as blades, the centre as stem, its grains as stalks), and every limit comes from the
// oracle's seeds (plant-parity.ts).
// Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER; measuring needs `bun scripts/fetch-world-sources.ts --infinigen`.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { listGeometryNodeGroups, runGeometryNodeGroup, withWarmGeometryNodes, type GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import { parityProblems, type KnownGap } from "../../oracle-parity.ts";
import { judgeAgainst, mean, measurePlants, oracleMissing, runOracle, type MeasureJob, type Measured } from "./plant-parity.ts";

const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const TIMEOUT = 900_000;
type Values = Record<string, GeometryNodeValue>;
/** A petal is a radian round from the one before, and the grains on the centre carry nothing. */
const LAYOUT = { loose: true, step: 180 / Math.PI };
const PARTS = { parts: { blade: ["Flower Petal"], stalk: ["Flower Centre"] }, ...LAYOUT };
/** Infinigen's slots: an empty one that its mesh primitives bring along, the centre, the petals. */
const ORACLE_PARTS = { parts: { blade: [2], stalk: [1] }, ...LAYOUT };
// The group was looked at on seeds 10 to 105 against the oracle's 3000 to 3191. These are others.
const ORACLE_SEED = 5000, ORACLES = 48, SEED = 7000, SEEDS = 24;
/**
 * What a flower head is judged by: its petals (how many, their size, outline, curl, angle and roll, how far they differ,
 * how they stand round the centre), the head (height, reach, petal area, cover, area by height), the grains, the centre
 * and the triangles. Left out is what only a plant's stem has (its lean, its bow, its foot and the first leaf on it),
 * and a grain's triangles, which this measure has as 0 for a flower without grains: the settings' test counts them.
 */
const MEASURES = [
  "leaves", "stalks", "stems", "length", "width", "full", "arch", "angle", "footAngle", "roll", "lengthVariety", "angleVariety", "gapVariety", "spiral",
  "height", "below", "reach", "area", "cover", "low", "midLow", "midHigh", "high", "stalkLength", "stalkThick", "stemHeight", "stemSpan",
  "triangles", "bladeTriangles", "stemTriangles",
];
const GAPS: KnownGap[] = [];
/** Detail 0.5 has to keep the shape for at most this share of the oracle's triangles. */
const LIGHT = 0.55;

const once = <T>(make: () => Promise<T>) => { let made: Promise<T> | undefined; return () => (made ??= make()); };
const work = once(() => mkdtemp(path.join(os.tmpdir(), "flower-test-")));
let runs = 0;
async function flower(values: Values, replay = false) {
  const directory = await work();
  return (await runGeometryNodeGroup({ schemaVersion: 1, group: "Flower", values, geometry: {} }, {
    outputDirectory: path.join(directory, `run-${(runs += 1)}`), baseDirectory: directory, cacheDirectory: path.join(directory, "cache"), replay,
  })).outputs.Mesh!;
}
/** Runs a test's steps on one Blender. */
const warm = (body: (t: test.TestContext) => Promise<void>) => async (t: test.TestContext) => withWarmGeometryNodes(() => body(t), { cacheDirectory: path.join(await work(), "cache") });
/** Grows every flower of `sets` (name: settings) and measures them. */
async function grown(sets: Record<string, Values>) {
  const jobs: MeasureJob[] = [];
  for (const [name, values] of Object.entries(sets)) jobs.push({ name, mesh: (await flower(values)).glb.path, ...PARTS });
  return measurePlants(await work(), jobs);
}

test("a flower is listed, stands on the ground, has a slot for its petals and one for its centre with UVs on the petals, and the same bytes for the same seed", { skip, timeout: TIMEOUT }, warm(async () => {
  const listed = (await listGeometryNodeGroups({ cacheDirectory: path.join(await work(), "cache") })).groups.find(({ name }) => name === "Flower");
  assert.deepEqual([listed?.family, listed?.supported, listed?.diagnostics], ["plants", true, []]);
  const first = await flower({ Seed: 3 }), again = await flower({ Seed: 3 }, true), other = await flower({ Seed: 4 });
  assert.equal(again.glb.sha256, first.glb.sha256);
  assert.equal(again.sidecar.sha256, first.sidecar.sha256);
  assert.notEqual(other.glb.sha256, first.glb.sha256, "another seed is another flower");

  const sidecar = JSON.parse(await readFile(first.sidecar.path, "utf8")) as { mesh: { materials: (string | null)[]; uvMaps: string[]; attributes: { name: string }[] } };
  assert.deepEqual([sidecar.mesh.materials, sidecar.mesh.uvMaps], [["Flower Petal", "Flower Centre"], ["UVMap"]]);
  assert.deepEqual(sidecar.mesh.attributes.map(({ name }) => name).filter((name) => name.startsWith("plant_")), [], "no working attribute is left");
  const root = (await new NodeIO().readBinary(new Uint8Array(await readFile(first.glb.path)))).getRoot();
  assert.deepEqual(root.listMaterials().map((made) => [made.getName(), made.getBaseColorFactor().map((v) => Math.round(v * 1000) / 1000)]),
    [["Flower Petal", [0.84, 0.15, 0.16, 1]], ["Flower Centre", [0.94, 0.64, 0.13, 1]]], "a plain colour for each part");
  const primitives = root.listMeshes().flatMap((made) => made.listPrimitives());
  const petals = primitives.find((primitive) => primitive.getMaterial()?.getName() === "Flower Petal")!, uv = petals.getAttribute("TEXCOORD_0")!;
  // A petal fills the square: across its width and from foot to tip.
  assert.deepEqual([uv.getMin([]), uv.getMax([])].flat().map((v) => Math.round(v * 1000) / 1000), [0, 0, 1, 1]);
  const lowest = Math.min(...primitives.map((primitive) => primitive.getAttribute("POSITION")!.getMin([])[1]!));
  assert.ok(Math.abs(lowest) < 1e-6, `the lowest point is at ${lowest}`);
}));

test("every setting does what it names", { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async () => {
  // One flower with nothing left to the seed but each petal's roll and where the grains stand: flat, straight petals
  // that all leave the centre at twenty degrees, and one setting changed at a time.
  const base: Values = {
    Seed: 7, Variety: 0, Petals: 20, Radius: 0.12, Centre: 0.15, "Petal Width": 0.5, "Outer Angle": 20, "Inner Angle": 20, Curl: 0, Wrinkle: 0, Ruffle: 0, Grains: 5000, "Grain Size": 0.001,
  };
  const sets: Record<string, Values> = {
    base: {}, more: { Petals: 31 }, none: { Petals: 0 }, twice: { Scale: 2 }, large: { Radius: 0.24 }, centred: { Centre: 0.3 }, wide: { "Petal Width": 1 },
    steep: { "Outer Angle": 60, "Inner Angle": 60 }, closing: { "Outer Angle": 0, "Inner Angle": 80 }, curled: { Curl: 60 }, curledDown: { Curl: -60 },
    wrinkled: { Wrinkle: 0.02 }, ruffled: { Ruffle: 0.05 }, bald: { Grains: 0 }, grainy: { Grains: 20000 }, coarseGrains: { "Grain Size": 0.002 },
    coarse: { Detail: 0.5, Wrinkle: 0.02 }, fine: { Detail: 2, Wrinkle: 0.02 }, alike: { Seed: 8 }, varied: { Variety: 1 }, variedOther: { Variety: 1, Seed: 8 },
  };
  const made = await grown(Object.fromEntries(Object.entries(sets).map(([name, values]) => [name, { ...base, ...values }])));
  const of = (name: keyof typeof sets) => made[name]!, m = (name: keyof typeof sets) => of(name).metrics;
  const near = (actual: number, expected: number, within: number, what: string) => assert.ok(Math.abs(actual - expected) <= within, `${what}: ${actual}, expected ${expected} within ${within}`);
  const more = (actual: number, than: number, what: string) => assert.ok(actual > than, `${what}: ${actual} is not more than ${than}`);

  assert.deepEqual([of("base").blades, of("base").stems, of("more").blades, of("none").blades, of("none").stems], [20, 1, 31, 0, 1], "Petals, round one centre");
  near(m("base").footAngle, 20, 1.5, "the base's petals leave the centre at twenty degrees");
  more(0.01, Math.abs(m("base").arch), "and are straight");
  of("twice").size.forEach((size, axis) => near(size / of("base").size[axis]!, 2, 1e-3, `Scale, along ${axis}`));
  near(m("large").reach / m("base").reach, 2, 0.02, "Radius");
  near(m("base").stemSpan, 0.12 * 0.15, 0.001, "Centre is a share of Radius");
  near(m("centred").stemSpan / m("base").stemSpan, 2, 0.04, "Centre");
  more(m("wide").width / m("base").width, 1.6, "Petal Width");
  near(m("steep").footAngle - m("base").footAngle, 40, 3, "Outer and Inner Angle together");
  more(1, m("base").angleVariety, "the same angle for every petal");
  // The first petal lies level and the last stands at 80 degrees less one step of twenty.
  const angles = of("closing").each.angle;
  near(Math.min(...angles), 0, 4, "Outer Angle is the first petal's");
  near(Math.max(...angles), 76, 5, "Inner Angle is what the last petal comes to");
  more(m("curled").angle, m("base").angle + 10, "Curl lifts the tips");
  more(-0.05, m("curled").arch, "Curl upwards leaves the middle of a petal under the line from foot to tip");
  more(m("curledDown").arch, 0.05, "and downwards over it");
  more(m("wrinkled").full, m("base").full * 1.1, "Wrinkle creases a petal, which takes more surface");
  more(m("ruffled").lengthVariety, m("base").lengthVariety + 0.01, "Ruffle pushes petals out of shape, each differently");
  assert.deepEqual([of("bald").stalks, m("bald").stalkLength], [0, 0], "Grains 0");
  more(of("base").stalks, 0, "Grains");
  more(of("grainy").stalks, of("base").stalks * 2, "more Grains");
  near(m("coarseGrains").stalkThick / m("base").stalkThick, 2, 0.2, "Grain Size");
  near(m("base").stalkLength / m("base").stalkThick, 4.7, 0.5, "a grain is much longer than thick");
  // As Infinigen builds it: a petal of 5 faces along by 16 across, a centre of 8 rings of 8, grains of 6 sides in 6 parts.
  // Counted on wrinkled petals: an unwrinkled petal's sides fall on one point each, and the measure drops such triangles.
  assert.deepEqual([m("wrinkled").bladeTriangles, m("wrinkled").stalkTriangles, m("wrinkled").stemTriangles], [160, 80, 112], "Detail 1");
  assert.deepEqual([m("coarse").bladeTriangles, m("coarse").stalkTriangles, m("coarse").stemTriangles], [96, 20, 112], "Detail 0.5");
  assert.deepEqual([m("fine").bladeTriangles, m("fine").stalkTriangles, m("fine").stemTriangles], [640, 308, 480], "Detail 2");
  near(m("coarse").length / m("wrinkled").length, 1, 0.02, "Detail keeps a petal's length");
  // Variety 0 leaves the proportions to the settings, whatever the seed; Variety 1 lets the seed move them.
  near(m("alike").stemSpan, m("base").stemSpan, 1e-6, "Variety 0: the centre");
  near(m("alike").length, m("base").length, 1e-3, "Variety 0: the petals");
  const moved = ["stemSpan", "length", "width", "footAngle", "reach"].filter((name) => Math.abs(m("variedOther")[name]! / m("varied")[name]! - 1) > 0.02);
  more(moved.length, 2, `Variety 1: two seeds differ by more than 2 % in ${moved}`);
}));

test("flower heads are as Infinigen's own, at full Detail triangle for triangle and at half for about half of them", { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async (t) => {
  const directory = await work();
  const jobs = Array.from({ length: ORACLES }, (_, i) => ({ name: `oracle-${i}`, source: "flower" as const, seed: ORACLE_SEED + i }));
  const drawn = await runOracle(directory, jobs);
  for (const { name } of jobs) assert.deepEqual(drawn[name]!.materials, [null, "material_1", "material"], `${name}: the oracle's slots`);
  const set = (label: string, count: number, extra: Values) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`${label}-${i}`, { Seed: SEED + i, ...extra }]));
  const measured = {
    ...await measurePlants(directory, [...jobs.map(({ name }) => ({ name, mesh: path.join(directory, `${name}.npz`), ...ORACLE_PARTS })), { name: "ball-0", control: "ball", parts: {}, ...LAYOUT }]),
    // What must not pass besides the ball: a bare centre, twice the petals, and every flower alike.
    ...await grown({ ...set("ours", SEEDS, {}), ...set("light", SEEDS, { Detail: 0.5 }), ...set("bare", 6, { Petals: 0 }), ...set("twice", 12, { Petals: 48 }), ...set("alike", 12, { Variety: 0 }) }),
  };
  const of = (label: string) => Object.entries(measured).filter(([name]) => name.startsWith(`${label}-`))
    .sort(([a], [b]) => Number(a.split("-")[1]) - Number(b.split("-")[1])).map(([, value]) => value) as Measured[];

  for (const label of ["oracle", "ours"]) {
    for (const [i, { blades, stems, unassigned, mapped }] of of(label).entries()) {
      assert.ok(blades >= 12 && blades <= 48 && stems === 1 && unassigned === 0 && mapped.blade === true, `${label} ${i}: ${blades} petals round one centre, with UVs`);
    }
  }
  for (const { bottom, foot, metrics } of of("ours")) {
    assert.ok(Math.abs(bottom) < 1e-6 && Math.hypot(foot[0]!, foot[1]!) < metrics.stemSpan!, `stands on the ground, its centre over the origin: ${bottom}, ${foot}`);
  }

  const judge = judgeAgainst(of("oracle"), 1, SEEDS, MEASURES);
  const sets = Object.fromEntries(["ours", "light", "bare", "ball", "twice", "alike"].map((label) => [label, judge(of(label))]));
  const average = (label: string, name: string) => mean(of(label).map(({ metrics }) => metrics[name]!));
  for (const [i, { name, value, limit }] of sets.ours!.entries()) {
    t.diagnostic(`${name}: oracle ${average("oracle", name).toPrecision(4)}, ours ${average("ours", name).toPrecision(4)}; off by ${value.toFixed(2)}, limit ${limit.toFixed(2)}; `
      + ["light", "bare", "ball", "twice", "alike"].map((label) => `${label} ${sets[label]![i]!.value.toFixed(2)}`).join(", "));
  }
  assert.deepEqual(parityProblems(sets.ours!, GAPS), []);
  // At half the Detail the shape has to hold; its triangles are what it is for.
  assert.deepEqual(parityProblems(sets.light!.filter(({ name }) => !name.toLowerCase().includes("triangles")), GAPS), []);
  const share = average("light", "triangles") / average("oracle", "triangles");
  t.diagnostic(`at Detail 0.5 ${average("light", "triangles").toFixed(0)} triangles, ${(share * 100).toFixed(0)} % of the oracle's`);
  assert.ok(share < LIGHT, `Detail 0.5 takes ${share} of the oracle's triangles`);

  const missed = (label: string) => sets[label]!.filter(({ value, limit }) => value > limit).map(({ name }) => name);
  for (const [label, expected] of Object.entries({
    bare: ["leaves", "length", "width", "full", "angle", "height", "reach", "area", "triangles"],
    ball: ["leaves", "stems", "length", "width", "full", "arch", "angle", "footAngle", "lengthVariety", "angleVariety", "gapVariety", "height", "stalkLength", "stemSpan", "triangles"],
    twice: ["leaves", "gapVariety", "area", "cover", "triangles"],
    alike: ["length", "arch", "footAngle", "lengthVariety", "reach"],
  })) {
    assert.deepEqual(expected.filter((name) => !missed(label).includes(name)), [], `${label} must miss`);
  }
}));
