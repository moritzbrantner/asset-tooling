// The Plant group (asset-tooling#1329) against its oracle, Infinigen's own basal plant, by docs/oracle-parity.md. The
// source "Infinigen Plant" hands the generator a number of leaves and a seed, so both sides get those; plant_measure.py
// takes both apart the same way, and every limit comes from the oracle's seeds (plant-parity.ts).
// Infinigen stands a plant on its lowest point, and the group does with Foot on Ground off: the comparison runs so.
// The setting is on by default, which the owner decided on 2026-12-24 (asset-tooling#1344), and has a test of its own.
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
const PARTS = { blade: ["Plant Leaf"], stalk: ["Plant Stem"] }, ORACLE_PARTS = { blade: [0], stalk: [1] };
/** The cases: plants of few, some and many leaves. Plant i of a set is of case i % 3. */
const LEAVES = [12, 6, 24];
// The group was looked at on seeds 10 to 33 against the oracle's 3000 to 3047. These are others.
const ORACLE_SEED = 5000, ORACLES = 48, SEED = 7000, SEEDS = 24;
/** What a plant's triangles are counted by: the same on both sides as Infinigen builds it, and not a matter of shape. */
const TRIANGLES = ["triangles", "bladeTriangles", "stalkTriangles", "stemTriangles"];
/** Detail 0.5 has to keep the shape for at most this share of the oracle's triangles. */
const LIGHT = 0.3;
const GAPS: KnownGap[] = [];
/** As Infinigen stands a plant, which is what is compared with it. */
const AS_ORACLE: Values = { "Foot on Ground": false };
/** Plant i of the comparison, as the oracle stands it: on the group's seeds, with the case's number of leaves. */
const settings = (i: number): Values => ({ Seed: SEED + i, Leaves: LEAVES[i % LEAVES.length]!, ...AS_ORACLE });
const set = (label: string, count: number, extra: (i: number) => Values) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`${label}-${i}`, { ...settings(i), ...extra(i) }]));
/**
 * What Foot on Ground leaves alone, of what is measured: how many leaves, stalks and stems, their triangles, the
 * stalks' thickness, where the leaves leave the stem and the stem itself. It changes how far leaves hang.
 */
const KEPT = ["leaves", "stalks", "stems", "gapVariety", "spiral", "firstLeaf", "stalkThick", "stemHeight", "stemRadius", "stemLean", "stemBow", "stemSpan", ...TRIANGLES];
/**
 * The plant of the first seed as `main` built it before the setting was there (80f174e7, 2026-12-24), which off has
 * to give: measured by plant_measure.py, lengths in metres and the angle in degrees. Off was compared byte for byte
 * with that build on 29 plants on one machine. The numbers stand here and not a hash, because the bytes of one
 * machine are not promised on another.
 */
const BEFORE = { triangles: 5492, stemBottom: 0.0644729, size: [0.1827067, 0.1849724, 0.1152383], area: 0.0244712, reach: 0.1147562, angle: -15.20693 };

const once = <T>(make: () => Promise<T>) => { let made: Promise<T> | undefined; return () => (made ??= make()); };
const work = once(() => mkdtemp(path.join(os.tmpdir(), "plant-test-")));
let runs = 0;
async function plant(values: Values, replay = false) {
  const directory = await work();
  return (await runGeometryNodeGroup({ schemaVersion: 1, group: "Plant", values, geometry: {} }, {
    outputDirectory: path.join(directory, `run-${(runs += 1)}`), baseDirectory: directory, cacheDirectory: path.join(directory, "cache"), replay,
  })).outputs.Mesh!;
}
/** Every point of a mesh file, in glTF's frame: Y is up. */
async function points(glb: string): Promise<number[][]> {
  const root = (await new NodeIO().readBinary(new Uint8Array(await readFile(glb)))).getRoot();
  return root.listMeshes().flatMap((mesh) => mesh.listPrimitives()).flatMap((primitive) => {
    const position = primitive.getAttribute("POSITION")!;
    return Array.from({ length: position.getCount() }, (_, i) => position.getElement(i, []) as number[]);
  });
}
/** Runs a test's steps on one Blender. */
const warm = (body: (t: test.TestContext) => Promise<void>) => async (t: test.TestContext) => withWarmGeometryNodes(() => body(t), { cacheDirectory: path.join(await work(), "cache") });
/** Grows every plant of `sets` (name: settings) and measures them. */
async function grown(sets: Record<string, Values>) {
  const jobs: MeasureJob[] = [];
  for (const [name, values] of Object.entries(sets)) jobs.push({ name, mesh: (await plant(values)).glb.path, parts: PARTS });
  return measurePlants(await work(), jobs);
}

test("a plant is listed, stands on the ground, has a slot for its leaves and one for its stem with UVs on the leaves, and the same bytes for the same seed", { skip, timeout: TIMEOUT }, warm(async () => {
  const listed = (await listGeometryNodeGroups({ cacheDirectory: path.join(await work(), "cache") })).groups.find(({ name }) => name === "Plant");
  assert.deepEqual([listed?.family, listed?.supported, listed?.diagnostics], ["plants", true, []]);
  const first = await plant({ Seed: 3 }), again = await plant({ Seed: 3 }, true), other = await plant({ Seed: 4 });
  assert.equal(again.glb.sha256, first.glb.sha256);
  assert.equal(again.sidecar.sha256, first.sidecar.sha256);
  assert.notEqual(other.glb.sha256, first.glb.sha256, "another seed is another plant");

  const sidecar = JSON.parse(await readFile(first.sidecar.path, "utf8")) as { mesh: { materials: (string | null)[]; uvMaps: string[]; attributes: { name: string }[] } };
  assert.deepEqual([sidecar.mesh.materials, sidecar.mesh.uvMaps], [["Plant Leaf", "Plant Stem"], ["UVMap"]]);
  assert.deepEqual(sidecar.mesh.attributes.map(({ name }) => name).filter((name) => name.startsWith("plant_")), [], "no working attribute is left");
  const root = (await new NodeIO().readBinary(new Uint8Array(await readFile(first.glb.path)))).getRoot();
  assert.deepEqual(root.listMaterials().map((made) => [made.getName(), made.getBaseColorFactor().map((v) => Math.round(v * 1000) / 1000)]),
    [["Plant Leaf", [0.09, 0.27, 0.045, 1]], ["Plant Stem", [0.23, 0.42, 0.07, 1]]], "a plain colour for each part");
  const primitives = root.listMeshes().flatMap((made) => made.listPrimitives());
  const leaves = primitives.find((primitive) => primitive.getMaterial()?.getName() === "Plant Leaf")!, uv = leaves.getAttribute("TEXCOORD_0")!;
  // A leaf fills the square: across its width and from foot to tip.
  assert.deepEqual([uv.getMin([]), uv.getMax([])].flat().map((v) => Math.round(v * 1000) / 1000), [0, 0, 1, 1]);
  const lowest = Math.min(...primitives.map((primitive) => primitive.getAttribute("POSITION")!.getMin([])[1]!));
  assert.ok(Math.abs(lowest) < 1e-6, `the lowest point is at ${lowest}`);
}));

test("every setting does what it names", { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async () => {
  // One plant with nothing left to the seed but each leaf's own size, roll and bend, and one setting changed at a time.
  const base: Values = { ...AS_ORACLE, Seed: 7, Variety: 0, Lean: 0, "Stem Wander": 0, "Leaf Length": 0.16, "Leaf Width": 0.8, Stalk: 0.15, "Stem Height": 0.03, "Stem Radius": 0.01, "Broad Leaves": 0 };
  // Leaves that all leave the stem at ten degrees and do nothing else: what hanging, curling, twisting and waving show against.
  const still = { Droop: 0, "Leaf Bend": 0, Twist: 0, Wave: 0 }, level = { ...still, "Lower Angle": 10, "Upper Angle": 10 };
  const sets: Record<string, Values> = {
    base: {}, more: { Leaves: 20 }, none: { Leaves: 0 }, twice: { Scale: 2 }, long: { "Leaf Length": 0.24 }, wide: { "Leaf Width": 1.2 }, broad: { "Broad Leaves": 1 },
    stalkless: { Stalk: 0 }, stalked: { Stalk: 0.3 }, level, steep: { ...still, "Lower Angle": 50, "Upper Angle": 50 }, fanned: { ...still, Stalk: 0, "Lower Angle": 70, "Upper Angle": 0 },
    hanging: { ...level, Droop: 0.9 }, grounded: { ...level, Droop: 0.9, "Foot on Ground": true }, curled: { ...level, "Leaf Bend": 0.4 }, twisted: { ...level, Twist: 90 }, waved: { ...level, Wave: 0.3 }, tall: { "Stem Height": 0.06 }, thick: { "Stem Radius": 0.02 },
    leaning: { Lean: 20 }, leaningMore: { Lean: 40 }, high: { "First Leaf": 0.6 }, low: { "First Leaf": 0 }, wandering: { "Stem Wander": 0.3 },
    coarse: { Detail: 0.5 }, fine: { Detail: 2 }, alike: { Seed: 8 }, varied: { Variety: 1 }, variedOther: { Variety: 1, Seed: 8 },
  };
  const made = await grown(Object.fromEntries(Object.entries(sets).map(([name, values]) => [name, { ...base, ...values }])));
  const of = (name: keyof typeof sets) => made[name]!, m = (name: keyof typeof sets) => of(name).metrics;
  const near = (actual: number, expected: number, within: number, what: string) => assert.ok(Math.abs(actual - expected) <= within, `${what}: ${actual}, expected ${expected} within ${within}`);
  const more = (actual: number, than: number, what: string) => assert.ok(actual > than, `${what}: ${actual} is not more than ${than}`);

  assert.deepEqual([of("base").blades, of("base").stalks, of("base").stems], [12, 12, 1], "Leaves: twelve by default, each on a stalk, round one stem");
  assert.deepEqual([of("more").blades, of("more").stalks, of("none").blades, of("none").stalks, of("none").stems], [20, 20, 0, 0, 1], "Leaves");
  of("twice").size.forEach((size, axis) => near(size / of("base").size[axis]!, 2, 1e-3, `Scale, along ${axis}`));
  near(m("long").length / m("base").length, 1.5, 0.01, "Leaf Length");
  near(m("wide").width / m("base").width, 1.5, 0.1, "Leaf Width");
  more(m("broad").full, m("base").full + 0.05, "Broad Leaves: an oval fills more of its length times width than a leaf that runs to a point");
  assert.deepEqual([of("stalkless").stalks, m("stalkless").stalkShare], [0, 0], "Stalk 0");
  near(m("stalked").stalkShare, 0.3, 0.03, "Stalk");
  near(m("steep").footAngle - m("level").footAngle, 40, 4, "Lower and Upper Angle together");
  more(1.5, m("level").angleVariety, "the same angle for every leaf");
  const fanned = of("fanned").each, byHeight = fanned.z.map((_, i) => i).sort((a, b) => fanned.z[a]! - fanned.z[b]!);
  more(fanned.angle[byHeight[0]!]! - fanned.angle[byHeight.at(-1)!]!, 50, "Lower Angle is the lowest leaf's and Upper Angle the top one's");
  more(m("level").angle - m("hanging").angle, 25, "Droop: the leaves hang");
  more(m("hanging").below, m("level").below + 0.1, "Droop: further under the stem's foot");
  more(0.02, m("grounded").below, "Foot on Ground: no leaf hangs under the stem's foot");
  more(m("grounded").angle, m("hanging").angle + 5, "Foot on Ground: the leaves hang as far as the ground and no further");
  more(m("level").angle, m("grounded").angle + 2, "Foot on Ground: they still hang");
  more(m("curled").angleVariety, m("level").angleVariety + 4, "Leaf Bend: leaves curl, some up and some down");
  more(m("twisted").roll, m("level").roll + 5, "Twist");
  more(m("waved").width / m("waved").length, (m("level").width / m("level").length) * 1.1, "Wave: the middle line swings sideways");
  near(m("tall").stemHeight / m("base").stemHeight, 2, 0.06, "Stem Height");
  near(m("thick").stemRadius / m("base").stemRadius, 2, 0.06, "Stem Radius");
  more(1, m("base").stemLean, "Lean 0 is upright");
  more(m("leaning").stemLean, 1, "Lean");
  more(m("leaningMore").stemLean, m("leaning").stemLean * 1.5, "more Lean");
  more(0.1, m("low").firstLeaf, "First Leaf 0");
  near(m("high").firstLeaf, 0.6, 0.1, "First Leaf");
  more(m("wandering").stemBow, m("base").stemBow * 1.2, "Stem Wander");
  // As Infinigen builds it: 20 rows of 5 faces whose ends run to a point, and tubes of 12 sides in 8 parts.
  assert.deepEqual([m("base").bladeTriangles, m("base").stalkTriangles], [190, 212], "Detail 1");
  assert.deepEqual([m("coarse").bladeTriangles, m("coarse").stalkTriangles], [54, 56], "Detail 0.5");
  assert.deepEqual([m("fine").bladeTriangles, m("fine").stalkTriangles], [780, 812], "Detail 2");
  near(m("coarse").length / m("base").length, 1, 0.02, "Detail keeps a leaf's length");
  near(m("coarse").stemRadius / m("base").stemRadius, 1, 0.1, "Detail keeps the stem's thickness");
  // Variety 0 leaves the proportions to the settings, whatever the seed; Variety 1 lets the seed move them.
  near(m("alike").stemHeight, m("base").stemHeight, 1e-5, "Variety 0: stem height");
  near(m("alike").stalkShare, m("base").stalkShare, 0.01, "Variety 0: stalk");
  const moved = ["stemHeight", "stemRadius", "stalkShare", "length", "width"].filter((name) => Math.abs(m("variedOther")[name]! / m("varied")[name]! - 1) > 0.02);
  more(moved.length, 2, `Variety 1: two seeds differ by more than 2 % in ${moved}`);
}));

test("Foot on Ground stands a plant on its stem's foot with nothing under the ground, and off stands it on its lowest point as before", { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async (t) => {
  const on = (i: number): Values => ({ ...settings(i), "Foot on Ground": true });
  const made = await grown({ ...set("off", SEEDS, () => ({})), ...Object.fromEntries(Array.from({ length: SEEDS }, (_, i) => [`on-${i}`, on(i)])) });
  const lifted: number[] = [], same: number[] = [];
  for (let i = 0; i < SEEDS; i += 1) {
    const off = made[`off-${i}`]!, grounded = made[`on-${i}`]!;
    // Off: the lowest point is on the ground, and the stem's foot wherever that leaves it.
    assert.ok(Math.abs(off.bottom) < 1e-6 && off.stemBottom > -1e-6, `plant ${i} without the setting: its lowest point is at ${off.bottom}, its stem's foot at ${off.stemBottom}`);
    lifted.push(off.stemBottom);
    // On: the stem's foot is on the ground, over the origin, and nothing is under the ground.
    assert.ok(Math.abs(grounded.bottom) < 1e-6 && Math.abs(grounded.stemBottom) < 1e-6, `plant ${i}: its lowest point is at ${grounded.bottom}, its stem's foot at ${grounded.stemBottom}`);
    assert.ok(Math.hypot(grounded.foot[0]!, grounded.foot[1]!) < grounded.metrics.stemRadius!, `plant ${i}: its stem stands over the origin, ${grounded.foot}`);
    // Only the stem's foot is in the ground's plane: a leaf rests two millimetres over it at Scale 1 (asset-tooling#1435).
    const low = (await points((await plant(on(i))).glb.path)).filter(([, up]) => up! < 0.0015);
    const out = Math.max(...low.map(([x, , z]) => Math.hypot(x!, z!)));
    assert.ok(low.length > 0 && out < 3 * grounded.metrics.stemRadius!, `plant ${i}: ${low.length} points lie on the ground, out to ${out} m`);
    // It is the same plant: as many leaves, stalks and triangles, and the same stem in the same place.
    assert.deepEqual([grounded.blades, grounded.stalks, grounded.stems, grounded.metrics.triangles], [off.blades, off.stalks, off.stems, off.metrics.triangles], `plant ${i}: leaves, stalks, stems, triangles`);
    for (const name of ["stemHeight", "stemRadius", "stemLean", "stemBow", "stemSpan"]) {
      assert.ok(Math.abs(grounded.metrics[name]! - off.metrics[name]!) <= 1e-4 * Math.max(1, Math.abs(off.metrics[name]!)), `plant ${i}: ${name} is ${grounded.metrics[name]}, without the setting ${off.metrics[name]}`);
    }
    assert.ok(Math.hypot(grounded.foot[0]! - off.foot[0]!, grounded.foot[1]! - off.foot[1]!) < 1e-6, `plant ${i}: the stem's foot stays where it is, seen from above`);
    // Its leaves hang less or as far, never further.
    assert.ok(grounded.metrics.angle! >= off.metrics.angle! - 0.01, `plant ${i}: its leaves stand at ${grounded.metrics.angle} degrees, without the setting at ${off.metrics.angle}`);
    if (off.stemBottom < 1e-9) same.push(i);
  }
  const floating = lifted.filter((height) => height > 0.05);
  t.diagnostic(`without the setting the stem's foot is ${(mean(lifted) * 100).toFixed(1)} cm above the ground on average, ${(Math.max(...lifted) * 100).toFixed(1)} cm at most, over 5 cm on ${floating.length} of ${SEEDS}; `
    + `no leaf hangs under the foot of ${same.length}`);
  assert.ok(floating.length >= SEEDS / 4, `the setting is tested on plants that float: ${floating.length} of ${SEEDS}`);
  // A plant none of whose leaves hangs under its stem's foot is the same either way, byte for byte.
  assert.ok(same.length > 0, "a plant with no leaf under its foot is among the seeds");
  for (const i of same) assert.equal((await plant(on(i))).glb.sha256, (await plant(settings(i))).glb.sha256, `plant ${i} has no leaf under its foot and is the same with the setting`);

  // Off is the plant as it was before the setting: the first seed's, by its numbers (see BEFORE).
  const { stemBottom, size, metrics } = made["off-0"]!, close = (actual: number, expected: number, within: number, what: string) => assert.ok(Math.abs(actual - expected) <= within, `${what}: ${actual}, before the setting ${expected}`);
  assert.equal(metrics.triangles, BEFORE.triangles);
  close(stemBottom, BEFORE.stemBottom, 2e-6, "the stem's foot above the ground");
  size.forEach((along, axis) => close(along, BEFORE.size[axis]!, 2e-6, `the size along ${axis}`));
  close(metrics.area!, BEFORE.area, 2e-6, "the leaves' area");
  close(metrics.reach!, BEFORE.reach, 2e-6, "the reach");
  close(metrics.angle!, BEFORE.angle, 2e-4, "the leaves' angle");
  t.diagnostic(`the first seed's plant without the setting has the SHA-256 ${(await plant(settings(0))).glb.sha256}; main built 5b1f336de0323892d651c6c2ff32ccd17994f1ecafcc8e9832b8dbc3cefe5053 on the machine it was compared on`);
}));

test("plants are as Infinigen's own basal plants, at full Detail triangle for triangle and at half for under a third of them", { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async (t) => {
  const directory = await work();
  const jobs = Array.from({ length: ORACLES }, (_, i) => ({ name: `oracle-${i}`, source: "plant" as const, seed: ORACLE_SEED + i, values: { count: LEAVES[i % LEAVES.length]! } }));
  await runOracle(directory, jobs);
  const measured = {
    ...await measurePlants(directory, [...jobs.map(({ name }) => ({ name, mesh: path.join(directory, `${name}.npz`), parts: ORACLE_PARTS })), { name: "ball-0", control: "ball", parts: {} }]),
    ...await grown({
      ...set("ours", SEEDS, () => ({})), ...set("light", SEEDS, () => ({ Detail: 0.5 })), ...set("grounded", SEEDS, () => ({ "Foot on Ground": true })),
      // What must not pass: a bare stem, twice the leaves, and every plant alike.
      ...set("bare", 6, () => ({ Leaves: 0 })), ...set("twice", 12, (i) => ({ Leaves: LEAVES[i % LEAVES.length]! * 2 })), ...set("alike", 12, () => ({ Variety: 0, Lean: 0 })),
    }),
  };
  const of = (label: string) => Object.entries(measured).filter(([name]) => name.startsWith(`${label}-`))
    .sort(([a], [b]) => Number(a.split("-")[1]) - Number(b.split("-")[1])).map(([, value]) => value) as Measured[];

  for (const label of ["oracle", "ours", "light"]) {
    for (const [i, { blades, stalks, stems, unassigned, mapped }] of of(label).entries()) {
      const leaves = LEAVES[i % LEAVES.length]!;
      assert.deepEqual([blades, stalks, stems, unassigned, mapped.blade], [leaves, leaves, 1, 0, true], `${label} ${i}: leaves, their stalks, one stem, UVs on the leaves`);
    }
  }
  for (const { bottom, foot, metrics } of [...of("ours"), ...of("light")]) {
    assert.ok(Math.abs(bottom) < 1e-6 && Math.hypot(foot[0]!, foot[1]!) < metrics.stemRadius!, `stands on the ground, its stem over the origin: ${bottom}, ${foot}`);
  }

  const judge = judgeAgainst(of("oracle"), LEAVES.length, SEEDS);
  const sets = Object.fromEntries(["ours", "light", "grounded", "bare", "ball", "twice", "alike"].map((label) => [label, judge(of(label))]));
  const average = (label: string, name: string) => mean(of(label).map(({ metrics }) => metrics[name]!));
  for (const [i, { name, limit }] of sets.ours!.entries()) {
    t.diagnostic(`${name}: oracle ${average("oracle", name).toPrecision(4)}, ours ${average("ours", name).toPrecision(4)}, at Detail 0.5 ${average("light", name).toPrecision(4)}; `
      + `off by ${sets.ours![i]!.value.toFixed(2)} and ${sets.light![i]!.value.toFixed(2)}, limit ${limit.toFixed(2)}; `
      + ["bare", "ball", "twice", "alike"].map((label) => `${label} ${sets[label]![i]!.value.toFixed(2)}`).join(", "));
  }
  assert.deepEqual(parityProblems(sets.ours!, GAPS), []);
  // At half the Detail the shape has to hold; its triangles are what it is for.
  assert.deepEqual(parityProblems(sets.light!.filter(({ name }) => !TRIANGLES.includes(name))), []);
  const share = average("light", "triangles") / average("oracle", "triangles");
  t.diagnostic(`triangles: oracle ${average("oracle", "triangles").toFixed(0)}, ours ${average("ours", "triangles").toFixed(0)}, at Detail 0.5 ${average("light", "triangles").toFixed(0)} (${(share * 100).toFixed(0)} %)`);
  assert.ok(share < LIGHT, `Detail 0.5 takes ${share} of the oracle's triangles`);
  // With Foot on Ground, the default, leaves hang no further than the ground, which the oracle's do. What the setting
  // leaves alone still meets its limits, and the log names what it moves out of the oracle's spread.
  assert.deepEqual(parityProblems(sets.grounded!.filter(({ name }) => KEPT.includes(name))), []);
  const moved = sets.grounded!.filter(({ value, limit }) => value > limit).map(({ name, value, limit }) => `${name} is off by ${value.toFixed(2)}, limit ${limit.toFixed(2)}`);
  t.diagnostic(`with Foot on Ground: ${moved.join("; ") || "every limit is met"}`);

  const missed = (label: string) => sets[label]!.filter(({ value, limit }) => value > limit).map(({ name }) => name);
  for (const [label, expected] of Object.entries({
    bare: ["leaves", "stalks", "length", "width", "area", "reach", "height", "triangles"],
    ball: ["leaves", "stalks", "stems", "length", "width", "full", "arch", "angle", "footAngle", "lengthVariety", "angleVariety", "gapVariety", "cover", "stalkShare", "stemHeight", "stemRadius", "triangles"],
    twice: ["leaves", "stalks", "gapVariety", "cover", "triangles"],
    alike: ["spiral", "midHigh", "stemHeight", "stemLean"],
  })) {
    assert.deepEqual(expected.filter((name) => !missed(label).includes(name)), [], `${label} must miss`);
  }
}));
