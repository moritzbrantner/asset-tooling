// The Chair group (asset-tooling#1358) against its oracle, Infinigen's own dining chair, by docs/oracle-parity.md. The
// source "Infinigen Chair" hands the generator a seed and nothing else, so both sides get a seed. furniture_measure.py
// measures both the same way, taking a chair apart by what is connected. Three comparisons: given what Infinigen drew
// for a chair, the group has to build that chair point for point with the bevels left out on both sides; with them, it
// has to come within the owner's two tolerances for rounded edges, one for its points (ROUNDED_TOLERANCE,
// asset-tooling#1372) and one for its UVs (ROUNDED_UV_TOLERANCE, asset-tooling#1388); and left to its own Seed its
// chairs have to be as Infinigen's are, every limit taken from the oracle's own seeds (furniture-parity.ts).
// Infinigen stands one dining chair in four on an office chair's wheels. The group builds legs only, on purpose (the
// owner's decision of 2026-12-24, asset-tooling#1373), so the comparisons are with Infinigen's chairs on legs.
// Infinigen ends a chair's legs half the seat's thickness below the seat's corners, where thick legs come up through a
// thin seat that dips far. The group ends them below the seat's face instead (Legs Under Seat, the owner's decision of
// 2026-12-24, asset-tooling#1384). A chair rebuilt from Infinigen's numbers has that setting off; the comparison of
// seeds has it on, as the group ships, and a test of its own shows that no leg is above its seat.
// Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER; measuring needs `bun scripts/fetch-world-sources.ts --infinigen`.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { listGeometryNodeGroups } from "../../../src/geometry-nodes.ts";
import { parityProblems, type KnownGap } from "../../oracle-parity.ts";
import { mean } from "./plant-parity.ts";
import {
  controlsMiss, FITTED, furthestApart, judgeFurniture, measureFurniture, more, near, once, oracleMissing, rebuiltJob, rebuiltMetrics, roundingControls, runner, runOracle, seatAsDrawn, seatDrawnBy, seatSettingCases,
  THIN_AND_DIPPED, underSeat,
  type Drawn, type Handed, type MeasureJob, type Measured, type Values,
} from "./furniture-parity.ts";

const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const TIMEOUT = 1_200_000;
const SLOTS = ["Chair Seat", "Chair Back", "Chair Slats", "Chair Legs"];
/** Every triangle is the chair's: it is taken apart by what is connected. Infinigen's chairs have up to five slots. */
const PARTS = { chair: SLOTS }, ORACLE_PARTS = { chair: [0, 1, 2, 3, 4, 5] };
// The group was looked at on the oracle's seeds 3000 to 3015. These are others.
const ORACLE_SEED = 5000, TRIED = 72, ORACLES = 48, SEED = 7000, SEEDS = 24;
/** How many of the oracle's chairs are also rebuilt with their edges as built. All 48 are rebuilt rounded. */
const PLAIN = 24;
/** How many of them are rebuilt wrongly as well, to show that the tolerances for rounded edges still tell: with sharp edges, with twice the rounding, and with the texture slid along. */
const CONTROLS = 8;
/** How many seeds the group's draws are counted over, without building a chair (`drawnBy`). */
const COUNTED = 100_000;
/** Metres a rebuilt chair's points, and its UVs, which are metres too, may be from the oracle's: a hundredth of a millimetre. */
const SAME = 1e-5;
/** What the measures of a chair's seeds leave out: the two loops of the rail, which a rounded rail's own points hide. */
const UNJUDGED = ["railLoopX", "railLoopY"];
/** Numbers over their limit, each with the issue that closes it (docs/oracle-parity.md). */
const GAPS: KnownGap[] = [];
/**
 * How many seeds are built to see that no chair's legs show on its seat (asset-tooling#1384), and two of them whose
 * legs do with Legs Under Seat off.
 */
const FITTED_SEEDS = 200, SHOWN = [1, 40];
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
function asDrawn(piece: Drawn): Values {
  const seat = seatAsDrawn(piece), base = piece.drawn.base_straight! as Handed;
  return {
    ...seat, "Leg Thickness": base.leg_diameter!, "Leg Inset": (1 - base.dimensions[0]! / (seat.Depth as number)) / 2, Splay: base.leg_placement_bottom_scale!,
    Stretchers: base.stretcher_increment! + 1, "Stretcher Height": 1 - base.stretcher_relative_pos!,
  };
}

/**
 * What the group draws for a seed at its default settings, for the choices and numbers a mesh shows exactly: its seat and back
 * (`seatDrawnBy`), and the stretchers on furniture.py's slot 26. The comparison checks it against the chairs it builds, so the
 * draws of many seeds can be counted without building them.
 */
function drawnBy(seed: number) {
  const seat = seatDrawnBy(seed, [0.41, 0.46]);
  return { ...seat, stretchers: [0, 4, 2][Math.floor(seat.unit(26) * 3)]! };
}

/** The oracle's chairs, run once for the comparisons: the first 48 on legs of 72 seeds, as Infinigen builds them and with their bevels left out. */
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
  // Under a seat that does not dip an upright leg has nothing to be made shorter by: the same bytes with Legs Under
  // Seat on and off. (A leg that leans has a tilted top, whose upper edge is trimmed.)
  const level: Values = { Seed: 3, Variety: 0, "Front Dip": 0, Splay: 1 };
  assert.equal((await run(level)).glb.sha256, (await run({ ...level, [FITTED]: false })).glb.sha256, "under a seat that does not dip");
}));

test("every setting does what it names", { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async () => {
  // One chair with slats, upright legs and nothing left to the seed, its edges as built, and one setting changed at a
  // time: the seat's and the back's (`seatSettingCases`), then the legs'.
  const base: Values = { Seed: 7, Variety: 0, Back: 1, "Slat Shape": 1, Splay: 1, Stretchers: 2, Rounded: false };
  const seat = seatSettingCases({ depth: 0.435, width: 0.45, height: 0.475 });
  const sets: Record<string, Values> = {
    ...seat.sets,
    stout: { "Leg Thickness": 0.09 }, inner: { "Leg Inset": 0.15 }, splayed: { Splay: 1.25 }, bare: { Stretchers: 1 }, crossed: { Stretchers: 3 }, raised: { "Stretcher Height": 0.75 },
    // A thin seat that dips far on thick legs, as the group ships and with its legs as Infinigen ends them.
    thin: { "Leg Thickness": 0.1, ...THIN_AND_DIPPED }, thinShown: { "Leg Thickness": 0.1, ...THIN_AND_DIPPED, [FITTED]: false },
  };
  const made = await built(Object.fromEntries(Object.entries(sets).map(([name, values]) => [name, { ...base, ...values }])), () => ({ through: true }));
  const m = (name: keyof typeof sets) => made[name]!.metrics, above = (name: keyof typeof sets) => made[name]!.through!;

  seat.check(m, drawnBy);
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
  // The seat's front edge is 0.75 * 0.15 of its depth lower in the middle, five times half its thickness, and thick
  // legs reach under where it dips: with Legs Under Seat off their tops stand out of it, and on they end below it.
  // Nothing else moves: the seat is as high, the feet stand where they did and the stretchers are where they were.
  more(above("thinShown"), 0.01, "Legs Under Seat off: thick legs come up through a thin seat that dips far");
  more(0, above("thin"), "Legs Under Seat: the legs end below the seat's upper face");
  for (const name of ["triangles", "open", "legs", "stretchers", "seatHeight", "seatThickness", "standX", "standY", "stretcherHeight"]) near(m("thin")[name]!, m("thinShown")[name]!, 1e-6, `Legs Under Seat leaves ${name} as it is`);
}));

test("given what Infinigen drew for a chair, the group builds that chair: point for point without the bevels, and with them within the tolerances for rounded edges, which sharp edges, twice the rounding and a slid texture miss", { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async (t: test.TestContext) => {
  const { jobs, drawn, mesh } = await oracle();
  const sets: Record<string, Values> = {}, against: Record<string, string> = {};
  for (const [i, { name }] of jobs.entries()) {
    const values = { Seed: 1, ...asDrawn(drawn[name]!) };
    if (i < PLAIN) [sets[`plain-${name}`], against[`plain-${name}`]] = [{ ...values, Rounded: false }, mesh(`plain-${name}`)];
    [sets[`rounded-${name}`], against[`rounded-${name}`]] = [values, mesh(name)];
    // What the tolerances must still tell from Infinigen's rounded chair.
    if (i < CONTROLS) for (const [label, wrong] of Object.entries(roundingControls(values))) [sets[`${label}-${name}`], against[`${label}-${name}`]] = [wrong, mesh(name)];
  }
  const made = await built(sets, (name) => ({ same: against[name]!, sameParts: ORACLE_PARTS, ...rebuiltJob(name) }));

  const kinds = new Set<string>();
  for (const [name, { same }] of Object.entries(made)) {
    const label = name.split("-")[0]!, numbers = drawn[name.slice(label.length + 1)]!.drawn;
    if (label !== "plain" && label !== "rounded") continue;
    kinds.add(numbers.chair_dining_seat_slat_back ? `slats of ${numbers.chair_dining_seat_slat_back.slat_profile_resolution} sides` : "panel").add(`stretchers ${numbers.base_straight!.stretcher_increment}`);
    for (const [mine, theirs] of Object.values(same!.triangles)) assert.equal(mine, theirs, `${name}: triangles`);
    assert.ok(same!.mapped !== null, `${name} has UVs`);
  }
  // Every kind of chair on legs that Infinigen builds is among them.
  assert.deepEqual([...kinds].sort(), ["panel", "slats of 24 sides", "slats of 4 sides", "stretchers 0", "stretchers 1", "stretchers 2"]);
  const furthest = furthestApart(made), { plain, rounded } = furthest;
  t.diagnostic(`${PLAIN} chairs rebuilt as built and ${jobs.length} rounded. Without the bevels a point is at most ${plain!.points.toExponential(1)} m off and a UV ${plain!.mapped.toExponential(1)}; with them a point ${rounded!.points.toExponential(2)} m and a UV ${rounded!.maps.toExponential(2)} m`);
  const metrics = rebuiltMetrics(furthest, SAME);
  assert.deepEqual(parityProblems(metrics, GAPS.filter(({ name }) => metrics.some((metric) => metric.name === name))), []);
  t.diagnostic(`${CONTROLS} ${controlsMiss(furthest, "chairs")}`);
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
  // Infinigen's dining chairs on wheels are left out of its sample: the group builds legs only, on purpose (#1373).
  t.diagnostic(`${(wheeled * 100).toFixed(0)} % of the oracle's ${TRIED} chairs stand on wheels and are left out; the group builds none`);
  assert.deepEqual(parityProblems(sets.ours!, GAPS.filter(({ name }) => names.includes(name))), []);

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

test(`left to its Seed, no leg of any of ${FITTED_SEEDS} chairs is above its seat's upper face; with Legs Under Seat off the legs of Seeds ${SHOWN.join(" and ")} are`, { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async (t: test.TestContext) => {
  t.diagnostic(await underSeat(built, FITTED_SEEDS, SHOWN, "chairs"));
  // The oracle ends every leg half the seat's thickness below the seat's corners. Whether one of its 48 chairs shows that is said, not required.
  const { directory, jobs, mesh } = await oracle();
  const theirs = Object.values(await measureFurniture(directory, jobs.map(({ name }) => ({ name, kind: "chair" as const, mesh: mesh(name), parts: ORACLE_PARTS, through: true })))).map(({ through }) => through!);
  t.diagnostic(`${theirs.filter((through) => through > 0).length} of the oracle's ${theirs.length} chairs on legs have a leg above the seat's upper face; the highest is ${(Math.max(...theirs) * 1000).toFixed(1)} mm from it`);
}));
