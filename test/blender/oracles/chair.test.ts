// The Chair group (asset-tooling#1358) against its oracle, Infinigen's own dining chair, by docs/oracle-parity.md. The
// source "Infinigen Chair" hands the generator a seed and nothing else, so both sides get a seed. furniture_measure.py
// measures both the same way, taking a chair apart by what is connected. Three comparisons: given what Infinigen drew
// for a chair, the group has to build that chair point for point with the bevels left out on both sides; with them, it
// has to come as near as Blender's Bevel node comes to the Bevel modifier; and left to its own Seed its chairs have to
// be as Infinigen's are, every limit taken from the oracle's own seeds (furniture-parity.ts).
// Infinigen stands one dining chair in four on an office chair's wheels. The group builds legs only (GAPS), so the
// comparisons are with Infinigen's chairs on legs.
// Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER; measuring needs `bun scripts/fetch-world-sources.ts --infinigen`.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { listGeometryNodeGroups } from "../../../src/geometry-nodes.ts";
import { seededUnit } from "../../../src/seeded.ts";
import { parityProblems, type KnownGap, type ParityMetric } from "../../oracle-parity.ts";
import { mean } from "./plant-parity.ts";
import { judgeFurniture, measureFurniture, oracleMissing, runner, runOracle, type Drawn, type MeasureJob, type Measured, type Values } from "./furniture-parity.ts";

const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const TIMEOUT = 1_200_000;
const SLOTS = ["Chair Seat", "Chair Back", "Chair Slats", "Chair Legs"];
/** Every triangle is the chair's: it is taken apart by what is connected. Infinigen's chairs have up to five slots. */
const PARTS = { chair: SLOTS }, ORACLE_PARTS = { chair: [0, 1, 2, 3, 4, 5] };
// The group was looked at on the oracle's seeds 3000 to 3015. These are others.
const ORACLE_SEED = 5000, TRIED = 72, ORACLES = 48, SEED = 7000, SEEDS = 24;
/** How many of the oracle's chairs are also rebuilt with their edges as built. All 48 are rebuilt rounded. */
const PLAIN = 24;
/** How many seeds the group's draws are counted over, without building a chair (`drawnBy`). */
const COUNTED = 100_000;
/** Metres a rebuilt chair's points, and its UVs, which are metres too, may be from the oracle's: a hundredth of a millimetre. */
const SAME = 1e-5;
/** What the measures of a chair's seeds leave out: the two loops of the rail, which a rounded rail's own points hide. */
const UNJUDGED = ["railLoopX", "railLoopY"];
/** Numbers over their limit, each with the issue that closes it (docs/oracle-parity.md). */
const GAPS: KnownGap[] = [
  { name: "rounded: the furthest point from the oracle's (m)", value: 0.006, issue: "#1372" },
  { name: "rounded: the furthest corner and UV from the oracle's (m)", value: 0.043, issue: "#1372" },
  { name: "the share of chairs on wheels, short of the oracle's", value: 0.25, issue: "#1373" },
];
/** The default chair's legs (to half the seat's thickness) and the lowest of its seat's underside (its thickness, and three quarters of its dip, down). */
const LEGS = 0.475 - 0.03, UNDERSIDE = 0.475 - 0.06 - 0.75 * 0.05 * 0.435;

const { work, run, warm } = runner("Chair");
/** Builds every chair of `sets` (name: settings) and measures them. `extra` adds to a chair's measuring job. */
async function built(sets: Record<string, Values>, extra: (name: string) => Partial<MeasureJob> = () => ({})) {
  const jobs: MeasureJob[] = [];
  for (const [name, values] of Object.entries(sets)) jobs.push({ name, kind: "chair", mesh: (await run(values)).glb.path, parts: PARTS, ...extra(name) } as MeasureJob);
  return measureFurniture(await work(), jobs);
}

/** The settings that make the group build the chair Infinigen drew: every number its generator handed its builders. */
function asDrawn({ drawn }: Drawn): Values {
  const slats = drawn.chair_dining_seat_slat_back, seat = (slats ?? drawn.chair_dining_seat_solid_back)! as Record<string, number> & { dimensions: number[] }, base = drawn.base_straight! as Record<string, number> & { dimensions: number[] };
  const [depth, width, height] = seat.dimensions as [number, number, number], over = seat.back_height! - seat.back_sink!;
  const made: Values = {
    Variety: 0, Depth: depth, Width: width, "Seat Height": height, "Seat Thickness": seat.thickness!, "Front Bow": seat.front_bow! / depth, "Rear Bow": seat.back_bow! / depth, "Front Dip": seat.front_dip! / depth,
    "Seat Rounding": seat.seat_round! / seat.thickness!, "Back Height": over, "Back Lean": seat.slant!, "Back Curve": -seat.back_bend! / (0.15 * over),
    "Leg Thickness": base.leg_diameter!, "Leg Inset": (1 - base.dimensions[0]! / depth) / 2, Splay: base.leg_placement_bottom_scale!, Stretchers: base.stretcher_increment! + 1, "Stretcher Height": 1 - base.stretcher_relative_pos!,
  };
  if (!slats) return { ...made, Back: 2, "Panel Thickness": seat.back_depth!, "Panel Rise": seat.top_rise!, "Panel Rounding": seat.back_round! / seat.back_depth! };
  return {
    ...made, Back: 1, "Slat Width": seat.slat_width!, "Slat Depth": seat.slat_depth! / seat.slat_width!, "Slat Gap": (seat.gap! - 0.0127) / (width - 0.0127), "Slat Shape": seat.slat_profile_resolution === 24 ? 1 : 2,
    "Rail Height": seat.crest_height!, "Rail Corner": seat.corner_r! / seat.crest_height!, "Rail Edge": seat.crest_depth_r! / seat.slat_depth!,
  };
}

/**
 * What the group draws for a seed at its default settings, for the choices and numbers a mesh shows exactly: the library's seed
 * function on furniture.py's slots (8 the back, 15 a slat's shape, 26 the stretchers; 0 the depth, 3 the seat's thickness from
 * its bell curve, 6 the dip, 9 the back's height). The comparison checks it against
 * the chairs it builds, so the draws of many seeds can be counted without building them.
 */
/** The normal distribution's share below x deviations (Abramowitz and Stegun 7.1.26, good to seven digits), and its inverse by halving. */
const below = (x: number) => {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2), tail = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x / 2);
  return x < 0 ? tail / 2 : 1 - tail / 2;
};
/** A number from a bell curve cut off at `least` and `most`, as Infinigen's clip_gaussian draws and furniture.py's `bell` does, at a share `unit` of the way. */
function bell(unit: number, average: number, deviation: number, least: number, most: number) {
  const share = below((least - average) / deviation) + unit * (below((most - average) / deviation) - below((least - average) / deviation));
  let [low, high] = [(least - average) / deviation, (most - average) / deviation];
  for (let step = 0; step < 60; step += 1) [low, high] = below((low + high) / 2) < share ? [(low + high) / 2, high] : [low, (low + high) / 2];
  return average + deviation * (low + high) / 2;
}

function drawnBy(seed: number) {
  const unit = (slot: number) => seededUnit(seed, slot, 0);
  const panel = unit(8) > 0.6;
  const depth = 0.41 + 0.05 * unit(0), thickness = bell(unit(3), 0.06, 0.04, 0.02, 0.2);
  return { panel, square: !panel && unit(15) > 2 / 3, stretchers: [0, 4, 2][Math.floor(unit(26) * 3)]!, thickness, dip: 0.15 * unit(6) ** 2 * depth, over: 0.35 + 0.2 * unit(9) };
}

/** The oracle's chairs, run once for the comparisons: the first 48 on legs of 72 seeds, as Infinigen builds them and with their bevels left out. */
const once = <T>(make: () => Promise<T>) => { let made: Promise<T> | undefined; return () => (made ??= make()); };
const oracle = once(async () => {
  const directory = await work();
  const tried = Array.from({ length: TRIED }, (_, i) => ({ name: `oracle-${i}`, source: "chair" as const, seed: ORACLE_SEED + i }));
  const drawn = await runOracle(directory, tried);
  const wheeled = tried.filter(({ name }) => !drawn[name]!.drawn.base_straight);
  const jobs = tried.filter(({ name }) => drawn[name]!.drawn.base_straight).slice(0, ORACLES);
  assert.equal(jobs.length, ORACLES, `${TRIED} seeds have ${ORACLES} chairs on legs`);
  await runOracle(directory, jobs.slice(0, PLAIN).map((job) => ({ ...job, name: `plain-${job.name}`, unrounded: true })));
  return { directory, jobs, drawn, wheeled: wheeled.length / TRIED, mesh: (name: string) => path.join(directory, `${name}.npz`) };
});

test("a chair is listed, stands on the floor, has a slot for its seat, its back, its slats and its legs with UVs on all, and the same bytes for the same seed", { skip, timeout: TIMEOUT }, warm(async () => {
  const listed = (await listGeometryNodeGroups({ cacheDirectory: path.join(await work(), "cache") })).groups.find(({ name }) => name === "Chair");
  assert.deepEqual([listed?.family, listed?.supported, listed?.diagnostics], ["furniture", true, []]);
  const first = await run({ Seed: 3, Back: 1 }), again = await run({ Seed: 3, Back: 1 }, true), other = await run({ Seed: 4, Back: 1 }), panel = await run({ Seed: 3, Back: 2 });
  assert.equal(again.glb.sha256, first.glb.sha256);
  assert.equal(again.sidecar.sha256, first.sidecar.sha256);
  assert.notEqual(other.glb.sha256, first.glb.sha256, "another seed is another chair");

  type Sidecar = { mesh: { materials: (string | null)[]; uvMaps: string[]; attributes: { name: string }[] } };
  const sidecar = JSON.parse(await readFile(first.sidecar.path, "utf8")) as Sidecar, solid = JSON.parse(await readFile(panel.sidecar.path, "utf8")) as Sidecar;
  assert.deepEqual([sidecar.mesh.materials, sidecar.mesh.uvMaps], [["Chair Seat", "Chair Slats", "Chair Back", "Chair Legs"], ["UVMap"]]);
  assert.deepEqual(solid.mesh.materials, ["Chair Seat", "Chair Back", "Chair Legs"], "a panel back has no slats");
  assert.deepEqual(sidecar.mesh.attributes.map(({ name }) => name).filter((name) => name.startsWith("furniture_")), [], "no working attribute is left");
  const root = (await new NodeIO().readBinary(new Uint8Array(await readFile(first.glb.path)))).getRoot();
  assert.deepEqual(root.listMaterials().map((made) => [made.getName(), made.getBaseColorFactor().map((v) => Math.round(v * 1000) / 1000)]),
    [["Chair Seat", [0.44, 0.23, 0.09, 1]], ["Chair Slats", [0.44, 0.23, 0.09, 1]], ["Chair Back", [0.21, 0.092, 0.035, 1]], ["Chair Legs", [0.13, 0.06, 0.03, 1]]], "a plain colour for each part");
  const primitives = root.listMeshes().flatMap((made) => made.listPrimitives());
  for (const primitive of primitives) assert.ok(primitive.getAttribute("TEXCOORD_0"), `${primitive.getMaterial()?.getName()} has UVs`);
  const lowest = Math.min(...primitives.map((primitive) => primitive.getAttribute("POSITION")!.getMin([])[1]!));
  assert.ok(Math.abs(lowest) < 1e-6, `the lowest point is at ${lowest}`);
}));

test("every setting does what it names", { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async () => {
  // One chair with slats, upright legs and nothing left to the seed, its edges as built, and one setting changed at a
  // time. `flat` has a square seat and an upright back, which the sizes of its parts are read on.
  const base: Values = { Seed: 7, Variety: 0, Back: 1, "Slat Shape": 1, Splay: 1, Stretchers: 2, Rounded: false };
  const flat: Values = { "Front Bow": 0, "Rear Bow": 0, "Front Dip": 0, "Back Lean": 0, "Back Curve": 0 }, panel: Values = { ...flat, Back: 2 };
  const sets: Record<string, Values> = {
    base: {}, flat, twice: { ...flat, Scale: 2 }, deep: { ...flat, Depth: 0.6 }, wide: { ...flat, Width: 0.6 }, high: { ...flat, "Seat Height": 0.6 }, thick: { ...flat, "Seat Thickness": 0.12 },
    bowed: { ...flat, "Front Bow": 0.2 }, rear: { ...flat, "Rear Bow": 0.2 }, dipped: { ...flat, "Front Dip": 0.1 },
    round: { ...flat, Rounded: true }, rounder: { ...flat, Rounded: true, "Seat Rounding": 0.45 },
    tall: { ...flat, "Back Height": 0.7 }, leaning: { "Back Lean": 0.4, "Back Curve": 0 }, upright: { "Back Lean": 0.1, "Back Curve": 0 }, hollow: { "Back Curve": 1 }, bulged: { "Back Curve": -1 },
    broad: { ...flat, "Slat Width": 0.06 }, shallow: { ...flat, "Slat Depth": 0.4 }, close: { ...flat, "Slat Gap": 0 }, far: { ...flat, "Slat Gap": 1 }, square: { ...flat, "Slat Shape": 2 },
    railed: { ...flat, "Rail Height": 0.12 }, loops: { ...flat, "Rail Corner": 0.4, "Rail Edge": 0.45 },
    panel, slab: { ...panel, "Panel Thickness": 0.09 }, risen: { ...panel, "Panel Rise": 0.1 }, panelRound: { ...panel, Rounded: true }, panelRounder: { ...panel, Rounded: true, "Panel Rounding": 0.45 },
    stout: { "Leg Thickness": 0.09 }, inner: { "Leg Inset": 0.15 }, splayed: { Splay: 1.25 }, bare: { Stretchers: 1 }, crossed: { Stretchers: 3 }, raised: { "Stretcher Height": 0.75 },
    one: { Subdivision: 1 }, alike: { Seed: 8 }, varied: { Variety: 1 }, variedOther: { Variety: 1, Seed: 8 },
  };
  const made = await built(Object.fromEntries(Object.entries(sets).map(([name, values]) => [name, { ...base, ...values }])));
  const m = (name: keyof typeof sets) => made[name]!.metrics;
  const near = (actual: number, expected: number, within: number, what: string) => assert.ok(Math.abs(actual - expected) <= within, `${what}: ${actual}, expected ${expected} within ${within}`);
  const more = (actual: number, than: number, what: string) => assert.ok(actual > than, `${what}: ${actual} is not more than ${than}`);

  for (const [name, wanted] of [["seatDepth", 0.435], ["seatWidth", 0.45], ["seatHeight", 0.475], ["seatThickness", 0.06], ["backHeight", 0.45]] as const) near(m("flat")[name]!, wanted, 1e-5, `${name} by default`);
  for (const name of ["height", "seatDepth", "seatWidth", "seatHeight", "seatThickness", "backHeight"]) near(m("twice")[name]! / m("flat")[name]!, 2, 1e-4, `Scale: ${name}`);
  near(m("deep").seatDepth!, 0.6, 1e-5, "Depth");
  near(m("wide").seatWidth!, 0.6, 1e-5, "Width");
  near(m("high").seatHeight!, 0.6, 1e-5, "Seat Height");
  near(m("thick").seatThickness!, 0.12, 1e-5, "Seat Thickness");
  // An edge's curve reaches three quarters of the way to its handles.
  near(m("bowed").frontBow!, 0.75 * 0.2 * 0.435, 1e-4, "Front Bow");
  near(m("rear").rearBow!, 0.75 * 0.2 * 0.435, 1e-4, "Rear Bow");
  near(m("dipped").seatThickness! - m("flat").seatThickness!, 0.75 * 0.1 * 0.435, 1e-4, "Front Dip: the middle of the front edge is that much lower");
  assert.deepEqual([m("flat").seatCorner, m("flat").open, m("round").open], [0, 0, 0], "as built, the seat reaches its corners; rounded or not, the chair is closed");
  more(m("round").seatCorner!, 0.01, "Rounded cuts the seat's corners");
  more(m("rounder").seatCorner!, m("round").seatCorner! * 1.4, "Seat Rounding");
  more(m("round").triangles!, m("flat").triangles! * 1.5, "Rounded takes well over half as many triangles again");
  near(m("tall").backHeight!, 0.7, 1e-5, "Back Height");
  near(m("flat").backLean!, 0, 1e-4, "Back Lean 0 is upright");
  more(m("leaning").backLean!, m("upright").backLean! * 3, "Back Lean");
  more(m("base").backBow!, m("hollow").backBow! + 0.02, "Back Curve bows the middle of the back backward");
  more(m("bulged").backBow!, m("base").backBow! + 0.02, "and less than 0 forward");
  near(m("flat").slatWidth!, 0.04219, 1e-4, "Slat Width by default");
  near(m("broad").slatWidth!, 0.06, 1e-4, "Slat Width");
  near(m("flat").slatDepth! / m("flat").slatWidth!, 0.8, 1e-3, "Slat Depth by default");
  near(m("shallow").slatDepth! / m("shallow").slatWidth!, 0.4, 1e-3, "Slat Depth");
  more(m("close").backPieces!, m("flat").backPieces!, "Slat Gap: a smaller gap sets more slats");
  assert.equal(m("far").backPieces, 3, "the widest gap leaves two slats under the rail");
  assert.deepEqual([m("flat").slatTriangles, m("square").slatTriangles], [236, 36], "Slat Shape: 24 sides, or 4");
  near(m("flat").railHeight!, 0.0675, 1e-5, "Rail Height by default");
  near(m("railed").railHeight!, 0.12, 1e-5, "Rail Height");
  // The rail's loops: a corner's as a share of its height, an edge's as a share of the slats' depth.
  near(m("loops").railLoopY! / m("loops").railHeight!, 0.4, 1e-3, "Rail Corner");
  near(m("loops").railLoopX! / m("loops").slatDepth!, 0.45, 1e-3, "Rail Edge");
  assert.deepEqual([m("panel").backPieces, m("panel").slatWidth, m("flat").backPieces! > 2], [1, 0, true], "Back: one panel, or slats under a rail");
  near(m("panel").backDepth!, 0.05, 1e-5, "Panel Thickness by default");
  near(m("slab").backDepth!, 0.09, 1e-5, "Panel Thickness");
  near(m("risen").backHeight! - m("panel").backHeight!, 0.75 * (0.1 - 0.03), 1e-4, "Panel Rise");
  more(m("panelRounder").backCorner!, m("panelRound").backCorner! * 1.2, "Panel Rounding");
  assert.deepEqual([m("base").legs, m("panel").legs], [4, 4], "four legs");
  near(m("stout").girthHigh! / m("base").girthHigh!, 1.5, 0.02, "Leg Thickness");
  more(m("base").standX! - m("inner").standX!, 0.1, "Leg Inset moves the legs in");
  near(m("base").reachLow! / m("base").reachHigh!, 1, 0.01, "Splay 1 is upright");
  // The outlines are cut at a quarter and at nine tenths of the height of the seat's underside.
  near(m("splayed").reachLow! / m("splayed").reachHigh!, (1 + 0.25 * (1 - 0.25 * UNDERSIDE / LEGS)) / (1 + 0.25 * (1 - 0.9 * UNDERSIDE / LEGS)), 0.01, "Splay");
  assert.deepEqual([m("bare").stretchers, m("base").stretchers, m("crossed").stretchers], [0, 4, 2], "Stretchers: none, round, crossed");
  // Measured against the seat's underside, which the dip takes below the legs' tops.
  near(m("base").stretcherHeight!, 0.6 * LEGS / UNDERSIDE, 0.01, "Stretcher Height by default");
  near(m("raised").stretcherHeight!, 0.75 * LEGS / UNDERSIDE, 0.01, "Stretcher Height");
  more(m("one").triangles!, m("base").triangles! * 3.5, "Subdivision: about four times the triangles each time");
  // Variety 0 leaves the proportions to the settings, whatever the seed; Variety 1 lets the seed move them.
  for (const name of ["seatDepth", "seatThickness", "backHeight", "backLean", "slatWidth", "girthHigh"]) near(m("alike")[name]!, m("base")[name]!, 1e-6, `Variety 0: ${name}`);
  const moved = ["seatDepth", "seatWidth", "seatThickness", "backHeight", "backLean", "girthHigh"].filter((name) => Math.abs(m("variedOther")[name]! / m("varied")[name]! - 1) > 0.02);
  more(moved.length, 3, `Variety 1: two seeds differ by more than 2 % in ${moved}`);
  // At Variety 1 a chair is what its seed draws: its seat as thick as the bell curve gives, lower in front by three
  // quarters of the dip drawn, and its back as high as drawn.
  for (const [name, seed] of [["varied", 7], ["variedOther", 8]] as const) {
    const { thickness, dip, over } = drawnBy(seed);
    near(m(name).seatThickness!, thickness + 0.75 * dip, 1e-4, `Seed ${seed}: the seat's thickness`);
    near(m(name).backHeight!, over, 1e-4, `Seed ${seed}: the back's height`);
  }
}));

test("given what Infinigen drew for a chair, the group builds that chair: point for point without the bevels, and with them as near as Blender's Bevel node comes", { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async (t: test.TestContext) => {
  const { jobs, drawn, mesh } = await oracle();
  const sets: Record<string, Values> = {}, against: Record<string, string> = {};
  for (const [i, { name }] of jobs.entries()) {
    if (i < PLAIN) [sets[`plain-${name}`], against[`plain-${name}`]] = [{ Seed: 1, ...asDrawn(drawn[name]!), Rounded: false }, mesh(`plain-${name}`)];
    [sets[`rounded-${name}`], against[`rounded-${name}`]] = [{ Seed: 1, ...asDrawn(drawn[name]!) }, mesh(name)];
  }
  const made = await built(sets, (name) => ({ same: against[name]!, sameParts: ORACLE_PARTS }));

  const kinds = new Set<string>();
  const furthest = { plain: 0, plainMapped: 0, rounded: 0, roundedMapped: 0 };
  for (const [name, { same }] of Object.entries(made)) {
    const numbers = drawn[name.replace(/^(plain|rounded)-/, "")]!.drawn, plain = name.startsWith("plain-");
    kinds.add(numbers.chair_dining_seat_slat_back ? `slats of ${numbers.chair_dining_seat_slat_back.slat_profile_resolution} sides` : "panel").add(`stretchers ${numbers.base_straight!.stretcher_increment}`);
    for (const [mine, theirs] of Object.values(same!.triangles)) assert.equal(mine, theirs, `${name}: triangles`);
    assert.ok(same!.mapped !== null, `${name} has UVs`);
    if (plain) [furthest.plain, furthest.plainMapped] = [Math.max(furthest.plain, same!.points), Math.max(furthest.plainMapped, same!.mapped!)];
    else [furthest.rounded, furthest.roundedMapped] = [Math.max(furthest.rounded, same!.points), Math.max(furthest.roundedMapped, same!.mapped!)];
  }
  // Every kind of chair on legs that Infinigen builds is among them.
  assert.deepEqual([...kinds].sort(), ["panel", "slats of 24 sides", "slats of 4 sides", "stretchers 0", "stretchers 1", "stretchers 2"]);
  t.diagnostic(`${PLAIN} chairs rebuilt as built and ${jobs.length} rounded. Without the bevels a point is at most ${furthest.plain.toExponential(1)} m off and a UV ${furthest.plainMapped.toExponential(1)}; with them ${furthest.rounded.toExponential(1)} m and ${furthest.roundedMapped.toExponential(1)}`);
  const metrics: ParityMetric[] = [
    { name: "as built: the furthest point from the oracle's (m)", value: furthest.plain, limit: SAME, bound: "max" },
    { name: "as built: the furthest corner and UV from the oracle's (m)", value: furthest.plainMapped, limit: SAME, bound: "max" },
    { name: "rounded: the furthest point from the oracle's (m)", value: furthest.rounded, limit: SAME, bound: "max" },
    { name: "rounded: the furthest corner and UV from the oracle's (m)", value: furthest.roundedMapped, limit: SAME, bound: "max" },
  ];
  assert.deepEqual(parityProblems(metrics, GAPS.filter(({ name }) => metrics.some((metric) => metric.name === name))), []);
}));

test("left to its Seed, chairs are as Infinigen's chairs on legs; a box, a chair without legs, one twice the size, a table and chairs all alike are not", { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async (t: test.TestContext) => {
  const { directory, jobs, wheeled, mesh } = await oracle();
  const set = (label: string, count: number, extra: (i: number) => Values) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`${label}-${i}`, { Seed: SEED + i, ...extra(i) }]));
  // Another piece of furniture: Infinigen's dining tables.
  const tables = Array.from({ length: 6 }, (_, i) => ({ name: `table-${i}`, source: "table" as const, seed: ORACLE_SEED + i }));
  await runOracle(directory, tables);
  const measured = {
    ...await measureFurniture(directory, [
      ...jobs.map(({ name }, i) => ({ name: `oracle-${i}`, kind: "chair" as const, mesh: mesh(name), parts: ORACLE_PARTS })),
      ...tables.map(({ name }) => ({ name, kind: "chair" as const, mesh: mesh(name), parts: ORACLE_PARTS })),
      ...Array.from({ length: 6 }, (_, i) => ({ name: `box-${i}`, kind: "chair" as const, control: "box" as const, size: [0.45, 0.45, 0.9 + 0.02 * i], parts: { chair: [] } })),
    ]),
    ...await built({
      ...set("ours", SEEDS, () => ({})), ...set("legless", 6, () => ({})),
      // What must not pass: twice the size, and every chair alike.
      ...set("twice", 12, () => ({ Scale: 2 })), ...set("alike", 12, () => ({ Variety: 0 })),
    }, (name) => (name.startsWith("legless-") ? { parts: { chair: SLOTS.slice(0, 3), legs: ["Chair Legs"] }, without: ["legs"] } : {})),
  };
  const of = (label: string) => Object.entries(measured).filter(([name]) => name.startsWith(`${label}-`))
    .sort(([a], [b]) => Number(a.split("-")[1]) - Number(b.split("-")[1])).map(([, value]) => value) as Measured[];

  for (const label of ["oracle", "ours"]) {
    for (const [i, { unassigned, mapped, metrics }] of of(label).entries()) assert.deepEqual([unassigned, mapped.chair, metrics.open, metrics.legs], [0, true, 0, 4], `${label} ${i}: all of it a chair with UVs, closed, on four legs`);
  }
  for (const { bottom } of of("ours")) assert.ok(Math.abs(bottom) < 1e-6, `stands on the floor: ${bottom}`);

  const names = Object.keys(of("oracle")[0]!.metrics).filter((name) => !UNJUDGED.includes(name));
  const judge = judgeFurniture(of("oracle"), 1, SEEDS, names);
  const controls = ["box", "legless", "twice", "table", "alike"];
  const sets = Object.fromEntries(["ours", ...controls].map((label) => [label, judge(of(label))]));
  const average = (label: string, name: string) => mean(of(label).map(({ metrics }) => metrics[name]!));
  for (const [i, { name, limit }] of sets.ours!.entries()) {
    t.diagnostic(`${name}: oracle ${average("oracle", name).toPrecision(4)}, ours ${average("ours", name).toPrecision(4)}; off by ${sets.ours![i]!.value.toFixed(2)}, limit ${limit.toFixed(2)}; `
      + controls.map((label) => `${label} ${sets[label]![i]!.value.toFixed(2)}`).join(", "));
  }
  // The share of Infinigen's dining chairs that stand on wheels, which the group does not build.
  const base: ParityMetric = { name: "the share of chairs on wheels, short of the oracle's", value: wheeled, limit: 0, bound: "max" };
  t.diagnostic(`${(wheeled * 100).toFixed(0)} % of the oracle's ${TRIED} chairs stand on wheels; the group builds none`);
  assert.deepEqual(parityProblems([...sets.ours!, base], GAPS.filter(({ name }) => name === base.name || names.includes(name))), []);

  // 24 chairs say little about how often a seed picks what. The group's draws are known without building: they are
  // the built chairs' own, and over many seeds they come as often as Infinigen's code draws them (chair.py: a panel
  // for 2 backs in 5, square slats for 1 slat back in 3, each kind of stretcher a third).
  for (const [i, { metrics }] of of("ours").entries()) {
    const { panel, square, stretchers } = drawnBy(SEED + i);
    assert.deepEqual([metrics.backPieces === 1, metrics.slatTriangles === 180, metrics.stretchers], [panel, square, stretchers], `chair ${i} is what its seed draws`);
  }
  const counted = Array.from({ length: COUNTED }, (_, seed) => drawnBy(seed)), slatted = counted.filter(({ panel }) => !panel);
  const shares = {
    "a panel back": [counted.filter(({ panel }) => panel).length / COUNTED, 0.4], "square slats": [slatted.filter(({ square }) => square).length / slatted.length, 1 / 3],
    "no stretchers": [counted.filter(({ stretchers }) => stretchers === 0).length / COUNTED, 1 / 3], "stretchers round": [counted.filter(({ stretchers }) => stretchers === 4).length / COUNTED, 1 / 3],
  };
  t.diagnostic(`over ${COUNTED} seeds: ${Object.entries(shares).map(([name, [mine, theirs]]) => `${name} ${mine!.toFixed(4)} (${theirs!.toFixed(4)})`).join(", ")}`);
  for (const [name, [mine, theirs]] of Object.entries(shares)) assert.ok(Math.abs(mine! / theirs! - 1) < 0.02, `${name}: ${mine} over ${COUNTED} seeds, ${theirs} as Infinigen draws`);

  const missed = (label: string) => sets[label]!.filter(({ value, limit }) => value > limit).map(({ name }) => name);
  for (const [label, expected] of Object.entries({
    box: ["seatHeight", "seatThickness", "backHeight", "legs", "triangles"],
    legless: ["legs", "stretchers", "standX", "standY", "girthLow", "girthHigh", "reachLow", "reachHigh"],
    twice: ["height", "seatHeight", "seatDepth", "seatWidth", "backHeight"],
    table: ["seatDepth", "seatWidth", "backHeight"],
    alike: ["seatDepth", "frontBow", "rearBow", "seatCorner", "girthHigh"],
  })) {
    assert.deepEqual(expected.filter((name) => !missed(label).includes(name)), [], `${label} must miss`);
  }
}));
