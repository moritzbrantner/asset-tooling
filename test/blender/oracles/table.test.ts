// The Table group (asset-tooling#1358) against its oracle, Infinigen's own dining table, by docs/oracle-parity.md. The
// source "Infinigen Table" hands the generator a length, a depth, a height and a seed, so both sides get those.
// furniture_measure.py measures both the same way. Two comparisons: given what Infinigen drew for a table the group has
// to build that very table, point for point; and left to its own Seed its tables have to be as Infinigen's are, every
// limit taken from the oracle's own seeds (furniture-parity.ts).
// Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER; measuring needs `bun scripts/fetch-world-sources.ts --infinigen`.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { listGeometryNodeGroups } from "../../../src/geometry-nodes.ts";
import { parityProblems, type KnownGap } from "../../oracle-parity.ts";
import { seededUnit } from "../../../src/seeded.ts";
import { mean } from "./plant-parity.ts";
import { judgeFurniture, measureFurniture, oracleMissing, runner, runOracle, type Drawn, type MeasureJob, type Measured, type OracleJob, type Values } from "./furniture-parity.ts";

const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const TIMEOUT = 900_000;
const PARTS = { top: ["Table Top"], base: ["Table Base"] }, ORACLE_PARTS = { top: [0], base: [1] };
/** The cases, as [length, depth, height]: the source's own table, its smallest and its largest. Table i of a set is of case i % 3. */
const SIZES = [[1.6, 0.9, 0.75], [1, 0.65, 0.6], [3, 1.3, 1]] as const;
/** A table lower than Infinigen's 0.4 m, under which legs splay less. Rebuilt point for point, not among the seeds. */
const LOW = [0.9, 0.9, 0.35] as const;
// The group was looked at on seeds 100 to 107 against the oracle's 3000 to 3015. These are others.
const ORACLE_SEED = 5000, ORACLES = 48, SEED = 7000, SEEDS = 24;
/** How many low tables are rebuilt from what the oracle drew, besides every one of the 48. */
const LOW_TABLES = 6;
/** How many seeds the group's draws are counted over, without building a table (`drawnBy`). */
const COUNTED = 100_000;
/**
 * Metres a rebuilt table's points, and its UVs, which are metres too, may be from the oracle's: a hundredth of a
 * millimetre. The two Blender versions came no further apart than 0.0006 mm, on the mesh as handed over and as rendered.
 */
const SAME = 1e-5;
const GAPS: KnownGap[] = [];

const { work, run, warm } = runner("Table");
const sized = ([Length, Depth, Height]: readonly number[]): Values => ({ Length: Length!, Depth: Depth!, Height: Height! });
/** Builds every table of `sets` (name: settings) and measures them. `extra` adds to a table's measuring job. */
async function built(sets: Record<string, Values>, extra: (name: string) => Partial<MeasureJob> = () => ({})) {
  const jobs: MeasureJob[] = [];
  for (const [name, values] of Object.entries(sets)) jobs.push({ name, kind: "table", mesh: (await run(values)).glb.path, parts: PARTS, ...extra(name) } as MeasureJob);
  return measureFurniture(await work(), jobs);
}

/** The settings that make the group build the table Infinigen drew: every number its generator handed its builders. */
function asDrawn({ drawn }: Drawn, [length, depth]: readonly number[]): Values {
  const number = (part: string, name: string) => drawn[part]![name] as number;
  const shorter = Math.min(length!, depth!), loops = drawn.table_top_rectangular!.top_support_loop_offset as number[], thickness = number("table_top_rectangular", "top_thickness");
  const top = { Variety: 0, "Top Thickness": thickness, "Corner Length": loops[0]! / length!, "Corner Depth": loops[1]! / depth!, "Edge Rounding": loops[2]! / thickness };
  if (drawn.base_straight) {
    return {
      ...top, Base: 1, "Leg Thickness": (number("base_straight", "leg_diameter") - 0.02) / shorter, "Leg Inset": number("base_straight", "leg_inset") / shorter,
      Splay: number("base_straight", "leg_placement_bottom_scale"), Stretchers: number("base_straight", "stretcher_increment") + 1, "Stretcher Height": 1 - number("base_straight", "stretcher_relative_pos"),
    };
  }
  if (drawn.base_pedestal) {
    return {
      ...top, Base: 2, "Pedestal Top": number("base_pedestal", "top_radius") / length!, "Pedestal Foot": number("base_pedestal", "bottom_radius") / length!,
      "Pedestal Column": number("base_pedestal", "flare"), "Pedestal Hollow": number("base_pedestal", "concavity"), "Pedestal Neck": number("base_pedestal", "neck_scale"),
    };
  }
  return { ...top, Base: 3, "Leg Thickness": (number("base_square", "leg_diameter") - 0.02) / shorter / 0.75, "Floor Rail": drawn.base_square!.has_bottom_connector ? 2 : 1 };
}
const baseOf = ({ drawn }: Drawn) => Object.keys(drawn).find((name) => name.startsWith("base_"))!;

/**
 * What the group draws for a seed at its default settings, for the numbers a mesh shows exactly: the library's seed
 * function on furniture.py's slots (0 the top's thickness, 1, 2 and 3 its corners and edge, 4 what shrinks them, 5 the
 * base, 9 the stretchers, 16 the floor rail). The comparison checks it against the tables it builds, so the draws of
 * many seeds can be counted without building them.
 */
function drawnBy(seed: number) {
  const unit = (slot: number) => seededUnit(seed, slot, 0);
  const pick = unit(5) * 3.6, base = pick > 3 ? "frames" : pick > 2 ? "pedestal" : "legs", shrink = unit(4) ** 2;
  return {
    base, feet: { legs: 4, pedestal: 1, frames: 2 }[base], stretchers: base === "legs" ? [0, 4, 2][Math.floor(unit(9) * 3)]! : 0, loops: base === "frames" && unit(16) < 2 / 3 ? 2 : 0,
    thickness: 0.03 + 0.05 * unit(0), loopX: (0.1 + 0.4 * unit(1)) * shrink, loopY: (0.1 + 0.4 * unit(2)) * shrink, loopZ: (0.1 + 0.4 * unit(3)) * (1 - shrink),
  };
}

/** The oracle's tables, run once for the comparisons: 48 over the three sizes and six low ones. */
const once = <T>(make: () => Promise<T>) => { let made: Promise<T> | undefined; return () => (made ??= make()); };
const oracle = once(async () => {
  const directory = await work();
  const jobs: (OracleJob & { size: readonly number[] })[] = [
    ...Array.from({ length: ORACLES }, (_, i) => ({ name: `oracle-${i}`, source: "table" as const, seed: ORACLE_SEED + i, size: SIZES[i % SIZES.length]! })),
    ...Array.from({ length: LOW_TABLES }, (_, i) => ({ name: `low-${i}`, source: "table" as const, seed: ORACLE_SEED + ORACLES + i, size: LOW })),
  ];
  const drawn = await runOracle(directory, jobs.map(({ size, ...job }) => ({ ...job, values: { dimensions: size } })));
  return { directory, jobs, drawn, mesh: (name: string) => path.join(directory, `${name}.npz`) };
});

test("a table is listed, stands on the floor, has a slot for its top and one for its base with UVs on both, and the same bytes for the same seed", { skip, timeout: TIMEOUT }, warm(async () => {
  const listed = (await listGeometryNodeGroups({ cacheDirectory: path.join(await work(), "cache") })).groups.find(({ name }) => name === "Table");
  assert.deepEqual([listed?.family, listed?.supported, listed?.diagnostics], ["furniture", true, []]);
  const first = await run({ Seed: 3 }), again = await run({ Seed: 3 }, true), other = await run({ Seed: 4 });
  assert.equal(again.glb.sha256, first.glb.sha256);
  assert.equal(again.sidecar.sha256, first.sidecar.sha256);
  assert.notEqual(other.glb.sha256, first.glb.sha256, "another seed is another table");

  const sidecar = JSON.parse(await readFile(first.sidecar.path, "utf8")) as { mesh: { materials: (string | null)[]; uvMaps: string[]; attributes: { name: string }[] } };
  assert.deepEqual([sidecar.mesh.materials, sidecar.mesh.uvMaps], [["Table Top", "Table Base"], ["UVMap"]]);
  assert.deepEqual(sidecar.mesh.attributes.map(({ name }) => name).filter((name) => name.startsWith("furniture_")), [], "no working attribute is left");
  const root = (await new NodeIO().readBinary(new Uint8Array(await readFile(first.glb.path)))).getRoot();
  assert.deepEqual(root.listMaterials().map((made) => [made.getName(), made.getBaseColorFactor().map((v) => Math.round(v * 1000) / 1000)]),
    [["Table Top", [0.21, 0.092, 0.035, 1]], ["Table Base", [0.44, 0.23, 0.09, 1]]], "a plain colour for each part");
  const primitives = root.listMeshes().flatMap((made) => made.listPrimitives());
  for (const primitive of primitives) assert.ok(primitive.getAttribute("TEXCOORD_0"), `${primitive.getMaterial()?.getName()} has UVs`);
  // The top's UVs are metres: its upper face is mapped as long and as deep as it is.
  const slab = primitives.find((primitive) => primitive.getMaterial()?.getName() === "Table Top")!;
  // The parts share their points' list: the top's are the ones its triangles name.
  const uvs = [...slab.getIndices()!.getArray()!].map((point) => slab.getAttribute("TEXCOORD_0")!.getElement(point, []));
  assert.deepEqual([0, 1].map((axis) => Math.round((Math.max(...uvs.map((uv) => uv[axis]!)) - Math.min(...uvs.map((uv) => uv[axis]!))) * 1000) / 1000), [1.6, 0.9]);
  const lowest = Math.min(...primitives.map((primitive) => primitive.getAttribute("POSITION")!.getMin([])[1]!));
  assert.ok(Math.abs(lowest) < 1e-6, `the lowest point is at ${lowest}`);
}));

test("every setting does what it names", { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async () => {
  // One table on four upright legs with nothing left to the seed, and one setting changed at a time. The others stand
  // on a pedestal or on frames.
  const base: Values = { Seed: 7, Variety: 0, Base: 1, Splay: 1, Stretchers: 2 }, post: Values = { Base: 2 }, framed: Values = { Base: 3, "Floor Rail": 2 };
  const round: Values = { Subdivision: 2, "Corner Length": 0.1, "Corner Depth": 0.1, "Edge Rounding": 0.2 };
  const sets: Record<string, Values> = {
    base: {}, long: { Length: 2.4 }, deep: { Depth: 1.2 }, high: { Height: 1 }, thick: { "Top Thickness": 0.08 }, heavy: { "Top Thickness": 0.5 },
    loops: { "Corner Length": 0.25, "Corner Depth": 0.05, "Edge Rounding": 0.4 }, even: { "Corner Length": 0, "Corner Depth": 0, "Edge Rounding": 0 },
    round, rounder: { ...round, "Corner Length": 0.3, "Corner Depth": 0.3 }, soft: { ...round, "Edge Rounding": 0.5 },
    stout: { "Leg Thickness": 0.16 }, inner: { "Leg Inset": 0.2 }, splayed: { Splay: 1.25 }, default: { Splay: 1.1 }, lowSplayed: { Splay: 1.25, Height: 0.3 },
    bare: { Stretchers: 1 }, crossed: { Stretchers: 3 }, raised: { "Stretcher Height": 0.75 },
    post, waisted: { ...post, "Pedestal Top": 0.062 }, footed: { ...post, "Pedestal Foot": 0.3 }, column: { ...post, "Pedestal Column": 0.85 }, flared: { ...post, "Pedestal Column": 0.3 },
    bell: { ...post, "Pedestal Hollow": 0 }, swept: { ...post, "Pedestal Hollow": 1 }, bulged: { ...post, "Pedestal Neck": 2.5 },
    framed, open: { ...framed, "Floor Rail": 1 }, barred: { ...framed, "Leg Thickness": 0.16 },
    one: { Subdivision: 1 }, three: { Subdivision: 3 },
    alike: { Seed: 8 }, varied: { Variety: 1 }, variedOther: { Variety: 1, Seed: 8 },
  };
  const made = await built(Object.fromEntries(Object.entries(sets).map(([name, values]) => [name, { ...base, ...values }])));
  const m = (name: keyof typeof sets) => made[name]!.metrics;
  const near = (actual: number, expected: number, within: number, what: string) => assert.ok(Math.abs(actual - expected) <= within, `${what}: ${actual}, expected ${expected} within ${within}`);
  const more = (actual: number, than: number, what: string) => assert.ok(actual > than, `${what}: ${actual} is not more than ${than}`);

  assert.deepEqual([m("base").length, m("base").depth, m("base").height].map((v) => Math.round(v! * 1e5) / 1e5), [1.6, 0.9, 0.75], "Length, Depth and Height by default, on upright legs");
  near(m("long").length!, 2.4, 1e-5, "Length");
  near(m("deep").depth!, 1.2, 1e-5, "Depth");
  near(m("high").height!, 1, 1e-5, "Height");
  near(m("base").thickness!, 0.055, 1e-5, "Top Thickness by default");
  near(m("thick").thickness!, 0.08, 1e-5, "Top Thickness");
  near(m("heavy").thickness!, 0.375, 1e-5, "Top Thickness, at most half the height");
  assert.deepEqual([m("base").feet, m("post").feet, m("framed").feet, m("post").stretchers, m("framed").stretchers], [4, 1, 2, 0, 0], "Base: four legs, a pedestal, two frames");
  // The loops, on the mesh as it is handed over; and what they do once it is subdivided.
  for (const [axis, wanted] of [["loopX", 0.25], ["loopY", 0.05], ["loopZ", 0.4]] as const) near(m("loops")[axis]!, wanted, 1e-5, `Corner Length, Corner Depth, Edge Rounding: ${axis}`);
  for (const axis of ["loopX", "loopY", "loopZ"]) near(m("even")[axis]!, 1 / 3, 1e-5, `at 0 the faces are equal: ${axis}`);
  assert.deepEqual([m("base").cornerCut, m("base").edgeCut], [0, 0], "Subdivision 0 is a box");
  more(m("round").cornerCut!, 0.01, "Subdivision rounds the corners");
  more(m("rounder").cornerCut!, m("round").cornerCut! * 2, "longer corners");
  more(m("soft").edgeCut!, m("round").edgeCut! * 1.3, "Edge Rounding");
  // A leg is 0.02 m plus the share of the shorter side: 0.092 and 0.164 m, and its outline grows as much.
  near(m("stout").girthHigh! / m("base").girthHigh!, 0.164 / 0.092, 0.02, "Leg Thickness");
  near((m("base").holdX! - m("inner").holdX!) * 0.8, 0.1 * 0.9, 1e-3, "Leg Inset moves the legs in by its share of the shorter side");
  near(m("base").reachLow! / m("base").reachHigh!, 1, 0.01, "Splay 1 is upright");
  // The outlines are cut at a quarter and at nine tenths of the legs: three quarters and a tenth of the splay.
  near(m("splayed").reachLow! / m("splayed").reachHigh!, (1 + 0.25 * 0.75) / (1 + 0.25 * 0.1), 0.01, "Splay");
  more(m("default").height!, 0.75, "splayed legs stand on a corner of their feet");
  near(m("default").height!, 0.75, 0.01, "and are no more than a centimetre higher for it");
  // A base 0.245 m high splays by that over 0.4 m of what a higher one does.
  near(m("lowSplayed").reachLow! / m("lowSplayed").reachHigh!, (1 + 0.25 * (0.245 / 0.4) * 0.75) / (1 + 0.25 * (0.245 / 0.4) * 0.1), 0.01, "a low table splays less");
  assert.deepEqual([m("bare").stretchers, m("base").stretchers, m("crossed").stretchers], [0, 4, 2], "Stretchers: none, round, crossed");
  near(m("base").stretcherHeight!, 0.6, 0.01, "Stretcher Height by default");
  near(m("raised").stretcherHeight!, 0.75, 0.01, "Stretcher Height");
  // The pedestal's mesh is drawn wider by what subdividing takes off a ring of 16 points.
  const ring = (2 + Math.cos(Math.PI / 8)) / 3;
  near(m("post").holdX! * 0.8, 0.031 * 1.6 / ring, 1e-4, "Pedestal Top by default");
  near(m("waisted").holdX! / m("post").holdX!, 2, 1e-3, "Pedestal Top");
  near(m("post").standX! * 0.8, 0.215 * 1.6 / ring, 1e-4, "Pedestal Foot by default");
  near(m("footed").standX! * 0.8, 0.3 * 1.6 / ring, 1e-4, "Pedestal Foot");
  more(m("flared").girthLow!, m("post").girthLow! * 1.1, "Pedestal Column: a short column is wide low down");
  more(m("post").girthLow!, m("column").girthLow! * 1.1, "Pedestal Column: a long one is narrow there");
  more(m("bell").girthLow!, m("swept").girthLow! * 1.3, "Pedestal Hollow: a bell is fuller than a sweep");
  more(m("bulged").girthHigh!, m("post").girthHigh! * 1.1, "Pedestal Neck");
  assert.deepEqual([m("framed").loops, m("open").loops, m("base").loops], [2, 0, 0], "Floor Rail closes each frame to a ring");
  near(m("barred").girthHigh! / m("framed").girthHigh!, (0.02 + 0.75 * 0.16 * 0.9) / (0.02 + 0.75 * 0.08 * 0.9), 0.02, "Leg Thickness, of which a frame's bar takes three quarters");
  assert.deepEqual([m("base").topTriangles, m("one").topTriangles, m("round").topTriangles, m("three").topTriangles], [108, 432, 1728, 6912], "Subdivision: four times the faces each time");
  more(m("one").baseTriangles!, m("base").baseTriangles! * 3.5, "of the base too");
  for (const name of Object.keys(sets)) assert.equal(m(name).open, 0, `${name} is closed`);
  // Variety 0 leaves the proportions to the settings, whatever the seed; Variety 1 lets the seed move them.
  for (const name of ["thickness", "loopX", "girthHigh", "holdX", "stretcherHeight"]) near(m("alike")[name]!, m("base")[name]!, 1e-6, `Variety 0: ${name}`);
  const moved = ["thickness", "loopX", "loopY", "girthHigh", "holdX", "stretcherHeight"].filter((name) => Math.abs(m("variedOther")[name]! / m("varied")[name]! - 1) > 0.02);
  more(moved.length, 3, `Variety 1: two seeds differ by more than 2 % in ${moved}`);
}));

test("given what Infinigen drew for a table, the group builds that table point for point, as it is handed over and as it is rendered", { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async (t: test.TestContext) => {
  const { directory, jobs, drawn, mesh } = await oracle();
  const rebuilt = jobs;
  // One table on each base as Infinigen renders it, three times subdivided.
  const rendered = ["base_straight", "base_pedestal", "base_square"].map((base) => rebuilt.find(({ name }) => baseOf(drawn[name]!) === base)!);
  assert.ok(rendered.every(Boolean), "the rebuilt tables stand on all three bases");
  await runOracle(directory, rendered.map(({ name, source, seed, size }) => ({ name: `rendered-${name}`, source, seed, values: { dimensions: size }, subdivided: true })));
  const sets: Record<string, Values> = {}, against: Record<string, string> = {};
  for (const { name, size } of rebuilt) [sets[name], against[name]] = [{ Seed: 1, ...sized(size), ...asDrawn(drawn[name]!, size) }, mesh(name)];
  for (const { name, size } of rendered) [sets[`rendered-${name}`], against[`rendered-${name}`]] = [{ Seed: 1, ...sized(size), ...asDrawn(drawn[name]!, size), Subdivision: 3 }, mesh(`rendered-${name}`)];
  const made = await built(sets, (name) => ({ same: against[name]!, sameParts: ORACLE_PARTS }));

  const bases = new Set<string>(), stretchers = new Set<number>(), rails = new Set<boolean>();
  let furthest = 0, furthestMapped = 0;
  for (const [name, { same, metrics }] of Object.entries(made)) {
    const { drawn: numbers } = drawn[name.replace("rendered-", "")]!;
    bases.add(baseOf({ drawn: numbers, materials: [] }));
    if (numbers.base_straight) stretchers.add(numbers.base_straight.stretcher_increment as number);
    if (numbers.base_square) rails.add(numbers.base_square.has_bottom_connector as boolean);
    for (const [part, [mine, theirs]] of Object.entries(same!.triangles)) assert.equal(mine, theirs, `${name}: triangles of the ${part}`);
    assert.ok(same!.points <= SAME, `${name}: a point is ${same!.points} m from the oracle's`);
    assert.ok(same!.mapped !== null && same!.mapped <= SAME, `${name}: a corner's place and UV are ${same!.mapped} from the oracle's`);
    [furthest, furthestMapped] = [Math.max(furthest, same!.points), Math.max(furthestMapped, same!.mapped!)];
    if (name.startsWith("rendered-")) t.diagnostic(`${name}: ${metrics.triangles} triangles, a point at most ${same!.points.toExponential(1)} m off`);
  }
  // Every kind of table Infinigen builds is among them.
  assert.deepEqual([[...bases].sort(), [...stretchers].sort(), [...rails].sort()], [["base_pedestal", "base_square", "base_straight"], [0, 1, 2], [false, true]]);
  t.diagnostic(`${rebuilt.length} tables rebuilt and ${rendered.length} rendered: a point at most ${furthest.toExponential(1)} m off, a UV at most ${furthestMapped.toExponential(1)}`);
}));

test("left to its Seed, tables are as Infinigen's own; a box, a top without a base, a table twice as high, a chair and tables all alike are not", { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async (t: test.TestContext) => {
  const { directory, jobs, mesh } = await oracle();
  const size = (i: number) => SIZES[i % SIZES.length]!;
  const settings = (i: number): Values => ({ Seed: SEED + i, ...sized(size(i)) });
  const set = (label: string, count: number, extra: (i: number) => Values) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`${label}-${i}`, { ...settings(i), ...extra(i) }]));
  // Another piece of furniture: Infinigen's dining chairs, their seats taken for a top.
  const chairs = Array.from({ length: 6 }, (_, i) => ({ name: `chair-${i}`, source: "chair" as const, seed: ORACLE_SEED + i }));
  const chairSlots = await runOracle(directory, chairs);
  const measured = {
    ...await measureFurniture(directory, [
      ...jobs.slice(0, ORACLES).map(({ name }) => ({ name, kind: "table" as const, mesh: mesh(name), parts: ORACLE_PARTS })),
      ...chairs.map(({ name }) => ({ name, kind: "table" as const, mesh: mesh(name), parts: { top: [1], base: chairSlots[name]!.materials.map((_, slot) => slot).filter((slot) => slot !== 1) } })),
      ...Array.from({ length: 6 }, (_, i) => ({ name: `box-${i}`, kind: "table" as const, control: "box" as const, size: [...size(i)], parts: { top: [] } })),
    ]),
    ...await built({
      ...set("ours", SEEDS, () => ({})), ...set("topOnly", 6, () => ({})),
      // What must not pass: twice the height, and every table alike.
      ...set("twice", 12, (i) => ({ Height: size(i)[2] * 2 })), ...set("alike", 12, () => ({ Variety: 0 })),
    }, (name) => (name.startsWith("topOnly-") ? { without: ["base"] } : {})),
  };
  const of = (label: string) => Object.entries(measured).filter(([name]) => name.startsWith(`${label}-`))
    .sort(([a], [b]) => Number(a.split("-")[1]) - Number(b.split("-")[1])).map(([, value]) => value) as Measured[];

  for (const label of ["oracle", "ours"]) {
    for (const [i, { unassigned, mapped, metrics }] of of(label).entries()) {
      assert.deepEqual([unassigned, mapped.top, mapped.base, metrics.open], [0, true, true, 0], `${label} ${i}: a top and a base, both with UVs, closed`);
    }
  }
  for (const { bottom, middle } of of("ours")) assert.ok(Math.abs(bottom) < 1e-6 && Math.hypot(middle[0]!, middle[1]!) < 1e-5, `stands on the floor over the origin: ${bottom}, ${middle}`);

  const judge = judgeFurniture(of("oracle"), SIZES.length, SEEDS);
  const controls = ["box", "topOnly", "twice", "chair", "alike"];
  const sets = Object.fromEntries(["ours", ...controls].map((label) => [label, judge(of(label))]));
  const average = (label: string, name: string) => mean(of(label).map(({ metrics }) => metrics[name]!));
  for (const [i, { name, limit }] of sets.ours!.entries()) {
    t.diagnostic(`${name}: oracle ${average("oracle", name).toPrecision(4)}, ours ${average("ours", name).toPrecision(4)}; off by ${sets.ours![i]!.value.toFixed(2)}, limit ${limit.toFixed(2)}; `
      + controls.map((label) => `${label} ${sets[label]![i]!.value.toFixed(2)}`).join(", "));
  }
  assert.deepEqual(parityProblems(sets.ours!, GAPS), []);

  // 24 tables say little about how often a seed picks what. The group's draws are known without building: they are
  // the built tables' own numbers, and over many seeds they come as often and as large as Infinigen's code draws them
  // (table.py and furniture_bases.py: bases 2 to 1 to 0.6, each kind of stretcher a third, a rail for 2 frames in 3, a
  // top 0.03 to 0.08 m thick, corners 0.1 to 0.5 of the size times a square, edges times what the square leaves).
  for (const [i, { metrics }] of of("ours").entries()) {
    const { base, ...numbers } = drawnBy(SEED + i);
    for (const [name, value] of Object.entries(numbers)) assert.ok(Math.abs(metrics[name]! - value) < 1e-5, `table ${i} (${base}): ${name} is ${metrics[name]}, drawn as ${value}`);
  }
  const counted = Array.from({ length: COUNTED }, (_, seed) => drawnBy(seed));
  const share = (some: unknown[], all: unknown[] = counted) => some.length / all.length;
  const legs = counted.filter(({ base }) => base === "legs"), framed = counted.filter(({ base }) => base === "frames");
  const shares = {
    "four legs": [share(legs), 2 / 3.6], pedestal: [share(counted.filter(({ base }) => base === "pedestal")), 1 / 3.6], frames: [share(framed), 0.6 / 3.6],
    "no stretchers": [share(legs.filter(({ stretchers }) => stretchers === 0), legs), 1 / 3], "stretchers round": [share(legs.filter(({ stretchers }) => stretchers === 4), legs), 1 / 3],
    "a floor rail": [share(framed.filter(({ loops }) => loops === 2), framed), 2 / 3],
    "thickness (m)": [mean(counted.map(({ thickness }) => thickness)), 0.055], "corner along the length": [mean(counted.map(({ loopX }) => loopX)), 0.1],
    "corner along the depth": [mean(counted.map(({ loopY }) => loopY)), 0.1], edge: [mean(counted.map(({ loopZ }) => loopZ)), 0.2],
  };
  t.diagnostic(`over ${COUNTED} seeds: ${Object.entries(shares).map(([name, [mine, theirs]]) => `${name} ${mine!.toFixed(4)} (${theirs!.toFixed(4)})`).join(", ")}`);
  for (const [name, [mine, theirs]] of Object.entries(shares)) assert.ok(Math.abs(mine! / theirs! - 1) < 0.02, `${name}: ${mine} over ${COUNTED} seeds, ${theirs} as Infinigen draws`);
  const thick = counted.map(({ thickness }) => thickness).sort((a, b) => a - b);
  assert.ok(thick[0]! >= 0.03 && thick.at(-1)! < 0.08 && thick[0]! < 0.0301 && thick.at(-1)! > 0.0799, `the top is ${thick[0]} to ${thick.at(-1)} m thick`);

  const missed = (label: string) => sets[label]!.filter(({ value, limit }) => value > limit).map(({ name }) => name);
  for (const [label, expected] of Object.entries({
    box: ["thickness", "feet", "holdX", "holdY", "girthLow", "girthHigh", "baseArea", "triangles", "topTriangles", "baseTriangles"],
    topOnly: ["feet", "standX", "standY", "holdX", "holdY", "girthLow", "girthHigh", "reachLow", "reachHigh", "baseArea", "triangles", "baseTriangles"],
    twice: ["height", "baseArea"],
    chair: ["height", "length", "depth", "thickness", "topTriangles", "open"],
    alike: ["thickness", "loopX", "loopZ"],
  })) {
    assert.deepEqual(expected.filter((name) => !missed(label).includes(name)), [], `${label} must miss`);
  }
}));
