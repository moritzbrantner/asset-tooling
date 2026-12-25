// The Bench group (asset-tooling#1358) against its oracle, Infinigen's own bench, by docs/oracle-parity.md. The source
// "Infinigen Bench" hands the generator a seed and nothing else, so both sides get a seed. furniture_measure.py measures
// both the same way, taking a bench apart by what is connected. Three comparisons, as for Chair, whose seat and back a
// bench has: given what Infinigen drew for a bench, the group has to build that bench point for point with the bevels
// left out on both sides; with them, it has to come within the owner's two tolerances for rounded edges, one for its
// points (ROUNDED_TOLERANCE, asset-tooling#1372) and one for its UVs (ROUNDED_UV_TOLERANCE, asset-tooling#1388); and
// left to its own Seed its benches have to be as Infinigen's are, every limit taken from the oracle's own seeds
// (furniture-parity.ts).
// Infinigen ends every base half the seat's thickness below the seat's corners, where a grid's legs or a frame's bar
// come up through a thin seat that dips far. The group ends them below the seat's face instead (Legs Under Seat, the
// owner's decision of 2026-12-24, asset-tooling#1384). A bench rebuilt from Infinigen's numbers has that setting off;
// the comparison of seeds has it on, as the group ships, and a test of its own shows that nothing is above a seat.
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
  bell, controlsMiss, FITTED, furthestApart, judgeFurniture, measureFurniture, more, near, once, oracleMissing, rebuiltJob, rebuiltMetrics, roundingControls, runner, runOracle, seatAsDrawn, seatDrawnBy, seatSettingCases,
  THIN_AND_DIPPED, underSeat,
  type Drawn, type Handed, type MeasureJob, type Measured, type Values,
} from "./furniture-parity.ts";

const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const TIMEOUT = 1_200_000;
const SLOTS = ["Bench Seat", "Bench Back", "Bench Slats", "Bench Legs"];
/** Every triangle is the bench's: it is taken apart by what is connected. Infinigen's benches have up to five slots. */
const PARTS = { bench: SLOTS }, ORACLE_PARTS = { bench: [0, 1, 2, 3, 4, 5] };
// The group was looked at on the oracle's seeds 3000 to 3023. These are others.
const ORACLE_SEED = 5000, ORACLES = 48, SEED = 7000, SEEDS = 24;
/** How many of the oracle's benches are also rebuilt rounded. All 48 are rebuilt with their edges as built, where every point of a base has to be the oracle's. */
const ROUNDED = 24;
/** How many of them are rebuilt wrongly as well, to show that the tolerances for rounded edges still tell: with sharp edges, with twice the rounding, and with the texture slid along. */
const CONTROLS = 8;
/** How many seeds the group's draws are counted over, without building a bench (`drawnBy`). */
const COUNTED = 100_000;
/** Metres a rebuilt bench's points, and its UVs, which are metres too, may be from the oracle's: a hundredth of a millimetre. */
const SAME = 1e-5;
/** What the measures of a bench's seeds leave out: the two loops of the rail, which a rounded rail's own points hide. */
const UNJUDGED = ["railLoopX", "railLoopY"];
/** Numbers over their limit, each with the issue that closes it (docs/oracle-parity.md). */
const GAPS: KnownGap[] = [];
/**
 * How many seeds are built to see that nothing a bench stands on shows on its seat (asset-tooling#1384), and three of
 * them that show it with Legs Under Seat off: Seed 6 and Seed 23 on a grid of legs, Seed 13 on two frames.
 */
const FITTED_SEEDS = 200, SHOWN = [6, 13, 23];
/** The default bench: its seat, what its base takes of it, its legs (to half the seat's thickness) and the lowest of its seat's underside (its thickness, and three quarters of its dip, down). */
const DEPTH = 0.44, WIDTH = 1.7, HEIGHT = 0.46, SPREAD = 0.94, LEGS = HEIGHT - 0.03, UNDERSIDE = HEIGHT - 0.06 - 0.75 * 0.05 * DEPTH;

const { work, run, warm } = runner("Bench");
/** Builds every bench of `sets` (name: settings) and measures them. `extra` adds to a bench's measuring job. */
async function built(sets: Record<string, Values>, extra: (name: string) => Partial<MeasureJob> = () => ({})) {
  const jobs: MeasureJob[] = [];
  for (const [name, values] of Object.entries(sets)) jobs.push({ name, kind: "bench", mesh: (await run(values)).glb.path, parts: PARTS, ...extra(name) } as MeasureJob);
  return measureFurniture(await work(), jobs);
}

/** What a bench stands on, by the builder Infinigen handed its numbers to. */
const baseOf = ({ drawn }: Drawn) => (drawn.base_straight ? "legs" : drawn.base_square ? "frames" : "grid");
/** The settings that make the group build the bench Infinigen drew: every number its generator handed its builders. */
function asDrawn(piece: Drawn): Values {
  const seat = seatAsDrawn(piece), { base_straight: legs, base_square: frames, storage_legs_grid: grid } = piece.drawn as Record<string, Handed | undefined>;
  const spread = (deep: number) => deep / (seat.Depth as number);
  if (legs) return { ...seat, Base: 1, "Base Spread": spread(legs.dimensions[0]!), "Leg Thickness": legs.leg_diameter!, Stretchers: legs.stretcher_increment! + 1, "Stretcher Height": 1 - legs.stretcher_relative_pos! };
  if (frames) return { ...seat, Base: 2, "Base Spread": spread(frames.dimensions[0]!), "Frame Thickness": frames.leg_diameter!, "Floor Rail": frames.has_bottom_connector ? 2 : 1 };
  return { ...seat, Base: 3, "Base Spread": spread(grid!.depth!), "Grid Leg Thickness": grid!.diameter_share!, "Grid Margin": grid!.margin_frac!, "Grid Spacing": grid!.spacing! };
}

/**
 * What the group draws for a seed at its default settings, for the choices and numbers a mesh shows exactly: its seat and back
 * (`seatDrawnBy`), and on furniture.py's slots its base (28), a base's stretchers (26), whether two frames have a rail
 * along the floor (31), and how many legs a grid has, from its spacing (34), its margin (33), the seat's width (1) and
 * what the base takes of the seat (29). The comparison checks it against the benches it builds, so the draws of many
 * seeds can be counted without building them.
 */
function drawnBy(seed: number) {
  const seat = seatDrawnBy(seed, [0.4, 0.48]), { unit } = seat;
  const pick = unit(28), base = pick > 0.6 ? "grid" : pick > 0.45 ? "frames" : "legs";
  const spread = 0.9 + 0.08 * unit(29), long = seat.depth * spread, across = (0.9 + 1.6 * unit(1)) * spread, margin = 0.04 + 0.04 * unit(33);
  const spacing = Math.min(bell(unit(34), 0.5, 0.3, 0.25, 1.4), 0.55 * Math.max(long, across));
  const row = (extent: number) => Math.max(2, Math.min(5, Math.floor(extent * (1 - 2 * margin) / spacing) + 1));
  return {
    ...seat, base, stretchers: base === "legs" ? [0, 4, 2][Math.floor(unit(26) * 3)]! : 0, rail: base === "frames" && unit(31) < 2 / 3,
    legs: base === "legs" ? 4 : base === "frames" ? 2 : 2 * (row(long) + row(across)) - 4,
  };
}
/** What a built bench stands on, read off its measures: two frames are two pieces, and of the others only the grid's legs are as thick low down as high up. */
const standsOn = ({ legs, girthLow, girthHigh }: Record<string, number>) => (legs === 2 ? "frames" : Math.abs(girthLow! - girthHigh!) < 1e-6 ? "grid" : "legs");

/** The oracle's benches, run once for the comparisons: 48 seeds as Infinigen builds them, and with their bevels left out. */
const oracle = once(async () => {
  const directory = await work();
  const jobs = Array.from({ length: ORACLES }, (_, i) => ({ name: `oracle-${i}`, source: "bench" as const, seed: ORACLE_SEED + i }));
  const drawn = await runOracle(directory, jobs);
  await runOracle(directory, jobs.map((job) => ({ ...job, name: `plain-${job.name}`, unrounded: true })));
  return { directory, jobs, drawn, mesh: (name: string) => path.join(directory, `${name}.npz`) };
});

test("a bench is listed, stands on the floor, has a slot for its seat, its back, its slats and its legs with UVs on all, and the same bytes for the same seed", { skip, timeout: TIMEOUT }, warm(async () => {
  const listed = (await listGeometryNodeGroups({ cacheDirectory: path.join(await work(), "cache") })).groups.find(({ name }) => name === "Bench");
  assert.deepEqual([listed?.family, listed?.supported, listed?.diagnostics], ["furniture", true, []]);
  const first = await run({ Seed: 3, Back: 1 }), again = await run({ Seed: 3, Back: 1 }, true), other = await run({ Seed: 4, Back: 1 }), panel = await run({ Seed: 3, Back: 2 });
  assert.equal(again.glb.sha256, first.glb.sha256);
  assert.equal(again.sidecar.sha256, first.sidecar.sha256);
  assert.notEqual(other.glb.sha256, first.glb.sha256, "another seed is another bench");

  type Sidecar = { mesh: { materials: (string | null)[]; uvMaps: string[]; attributes: { name: string }[] } };
  const sidecar = JSON.parse(await readFile(first.sidecar.path, "utf8")) as Sidecar, solid = JSON.parse(await readFile(panel.sidecar.path, "utf8")) as Sidecar;
  assert.deepEqual([sidecar.mesh.materials, sidecar.mesh.uvMaps], [["Bench Seat", "Bench Slats", "Bench Back", "Bench Legs"], ["UVMap"]]);
  assert.deepEqual(solid.mesh.materials, ["Bench Seat", "Bench Back", "Bench Legs"], "a panel back has no slats");
  assert.deepEqual(sidecar.mesh.attributes.map(({ name }) => name).filter((name) => name.startsWith("furniture_")), [], "no working attribute is left");
  const root = (await new NodeIO().readBinary(new Uint8Array(await readFile(first.glb.path)))).getRoot();
  assert.deepEqual(root.listMaterials().map((made) => [made.getName(), made.getBaseColorFactor().map((v) => Math.round(v * 1000) / 1000)]),
    [["Bench Seat", [0.44, 0.23, 0.09, 1]], ["Bench Slats", [0.44, 0.23, 0.09, 1]], ["Bench Back", [0.21, 0.092, 0.035, 1]], ["Bench Legs", [0.13, 0.06, 0.03, 1]]], "a plain colour for each part");
  const primitives = root.listMeshes().flatMap((made) => made.listPrimitives());
  for (const primitive of primitives) assert.ok(primitive.getAttribute("TEXCOORD_0"), `${primitive.getMaterial()?.getName()} has UVs`);
  const lowest = Math.min(...primitives.map((primitive) => primitive.getAttribute("POSITION")!.getMin([])[1]!));
  assert.ok(Math.abs(lowest) < 1e-6, `the lowest point is at ${lowest}`);
  // Under a seat that does not dip an upright leg has nothing to be made shorter by: four legs and a grid are the
  // same bytes with Legs Under Seat on and off. (Two frames lean a little, so their bars' upper edges are trimmed.)
  for (const Base of [1, 3]) {
    const level: Values = { Seed: 3, Variety: 0, "Front Dip": 0, Base };
    assert.equal((await run(level)).glb.sha256, (await run({ ...level, [FITTED]: false })).glb.sha256, `Base ${Base} under a seat that does not dip`);
  }
  // A grid's legs are mapped in metres up their sides, and those that Legs Under Seat makes shorter still are: V is
  // the height over the floor at every corner of a side. Under a thin seat that dips far the legs differ in height.
  const thin = await new NodeIO().readBinary(new Uint8Array(await readFile((await run({ Seed: 3, Variety: 0, Base: 3, ...THIN_AND_DIPPED })).glb.path)));
  const tops: number[] = [];
  let sides = 0;
  for (const primitive of thin.getRoot().listMeshes().flatMap((made) => made.listPrimitives()).filter((made) => made.getMaterial()?.getName() === "Bench Legs")) {
    const [position, normal, map] = ["POSITION", "NORMAL", "TEXCOORD_0"].map((name) => primitive.getAttribute(name)!);
    // The parts share their points: the legs' are those their triangles name.
    for (const i of new Set(primitive.getIndices()!.getArray()!)) {
      // In a GLB Y is up, and V runs down.
      const high = position!.getElement(i, [])[1]!, up = normal!.getElement(i, [])[1]!;
      if (up > 0.5) tops.push(high);
      if (Math.abs(up) > 0.5) continue;
      sides += 1;
      near(1 - map!.getElement(i, [])[1]!, high, 1e-5, "a grid leg's side is mapped in metres up it");
    }
  }
  more(sides, 0, "the corners of the legs' sides");
  more(Math.max(...tops) - Math.min(...tops), 0.01, "the legs in the middle of the front row end lower than those at the corners");
}));

test("every setting does what it names", { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async () => {
  // One bench with slats on four legs and nothing left to the seed, its edges as built, and one setting changed at a
  // time: the seat's and the back's (`seatSettingCases`, as for Chair), then those of each base.
  const base: Values = { Seed: 7, Variety: 0, Back: 1, "Slat Shape": 1, Base: 1, Stretchers: 2, Rounded: false };
  const seat = seatSettingCases({ depth: DEPTH, width: WIDTH, height: HEIGHT });
  const frames: Values = { Base: 2, "Floor Rail": 1 }, grid: Values = { Base: 3 };
  const sets: Record<string, Values> = {
    ...seat.sets,
    narrow: { "Base Spread": 0.7 }, stout: { "Leg Thickness": 0.09 }, bare: { Stretchers: 1 }, crossed: { Stretchers: 3 }, raised: { "Stretcher Height": 0.75 },
    frames, bar: { ...frames, "Frame Thickness": 0.12 }, closed: { ...frames, "Floor Rail": 2 },
    grid, post: { ...grid, "Grid Leg Thickness": 0.15 }, inset: { ...grid, "Grid Margin": 0.2 }, tight: { ...grid, "Grid Spacing": 0.3 }, sparse: { ...grid, "Grid Spacing": 2 }, gridNarrow: { ...grid, "Base Spread": 0.7 },
    // A seat deep enough for four legs each way: the four in the middle of the grid are not built.
    ring: { ...grid, Depth: 1.4, Width: 1.4, "Grid Spacing": 0.3 },
    // A thin seat that dips far, on a grid and on frames, as the group ships and with its base as Infinigen ends it.
    thin: { ...grid, ...THIN_AND_DIPPED }, thinShown: { ...grid, ...THIN_AND_DIPPED, [FITTED]: false },
    thinBar: { ...frames, ...THIN_AND_DIPPED }, thinBarShown: { ...frames, ...THIN_AND_DIPPED, [FITTED]: false },
  };
  const made = await built(Object.fromEntries(Object.entries(sets).map(([name, values]) => [name, { ...base, ...values }])), () => ({ through: true }));
  const m = (name: keyof typeof sets) => made[name]!.metrics, above = (name: keyof typeof sets) => made[name]!.through!;

  seat.check(m, drawnBy);
  assert.deepEqual([m("base").legs, m("frames").legs, m("grid").legs], [4, 2, 6], "Base: four legs, two frames, or a grid of legs, three in a row at the default spacing");
  // Four legs stand upright at the base's corners, their tops' outer corners on its sides and their feet half as wide.
  // Across the width the seat is the same on both sides; along the depth its bowed edges are part of what is measured.
  near(m("base").standY!, SPREAD, 0.03, "Base Spread by default: how far out the legs stand, of half the seat's width");
  near(m("narrow").standY! / m("base").standY!, 0.7 / SPREAD, 0.01, "Base Spread");
  more(m("base").standX! - m("narrow").standX!, 0.15, "Base Spread, along the depth");
  near(m("base").reachLow! / m("base").reachHigh!, 1, 0.01, "four legs are upright");
  near(m("stout").girthHigh! / m("base").girthHigh!, 1.5, 0.02, "Leg Thickness");
  assert.deepEqual([m("bare").stretchers, m("base").stretchers, m("crossed").stretchers], [0, 4, 2], "Stretchers: none, round, crossed");
  // Measured against the seat's underside, which the dip takes below the legs' tops.
  near(m("base").stretcherHeight!, 0.6 * LEGS / UNDERSIDE, 0.01, "Stretcher Height by default");
  near(m("raised").stretcherHeight!, 0.75 * LEGS / UNDERSIDE, 0.01, "Stretcher Height");
  // A level cut goes through a frame's two uprights; a rail along the floor closes each frame to a ring.
  near(m("bar").girthLow! / m("frames").girthLow!, 0.12 / 0.085, 0.02, "Frame Thickness");
  assert.deepEqual([m("frames").loops, m("closed").loops, m("frames").stretchers, m("base").loops], [0, 2, 0, 0], "Floor Rail");
  // A leg of the grid is square, 0.02 m and a share of the base's shorter side across; six of them are cut level.
  near(m("grid").girthLow!, 6 * 4 * (0.02 + 0.075 * DEPTH * SPREAD), 1e-4, "Grid Leg Thickness by default");
  near(m("post").girthLow!, 6 * 4 * (0.02 + 0.15 * DEPTH * SPREAD), 1e-4, "Grid Leg Thickness");
  near(m("grid").girthHigh!, m("grid").girthLow!, 1e-6, "a grid's legs are upright and as thick all the way");
  near(m("grid").standY!, SPREAD * (1 - 2 * 0.06), 1e-4, "Grid Margin by default: the legs stand that share of the base in from its sides");
  near(m("inset").standY!, SPREAD * (1 - 2 * 0.2), 1e-4, "Grid Margin");
  near(m("gridNarrow").standY!, 0.7 * (1 - 2 * 0.06), 1e-4, "Base Spread, for a grid");
  assert.deepEqual([m("tight").legs, m("sparse").legs], [10, 4], "Grid Spacing: five legs in a row at most, and two at least");
  assert.equal(m("ring").legs, 12, "four legs each way leave out the four in the middle");
  // The seat's front edge is 0.75 * 0.15 of its depth lower in the middle, five times half its thickness: with Legs
  // Under Seat off the legs in the middle of the grid's front row and the front frame's bar stand out of it, and on
  // they end below it. Nothing else moves: the seat is as high and the feet stand where they did.
  more(above("thinShown"), 0.02, "Legs Under Seat off: a grid's legs come up through a thin seat that dips far");
  more(above("thinBarShown"), 0.02, "Legs Under Seat off: a frame's bar does");
  more(0, above("thin"), "Legs Under Seat: a grid's legs end below the seat's upper face");
  more(0, above("thinBar"), "Legs Under Seat: a frame's bar ends below the seat's upper face");
  for (const [fitted, plain] of [["thin", "thinShown"], ["thinBar", "thinBarShown"]] as const) {
    for (const name of ["triangles", "open", "legs", "seatHeight", "seatThickness", "standX", "standY"]) near(m(fitted)[name]!, m(plain)[name]!, 1e-6, `Legs Under Seat leaves ${name} as it is (${fitted})`);
  }
}));

test("given what Infinigen drew for a bench, the group builds that bench: point for point without the bevels, and with them within the tolerances for rounded edges, which sharp edges, twice the rounding and a slid texture miss", { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async (t: test.TestContext) => {
  const { jobs, drawn, mesh } = await oracle();
  const sets: Record<string, Values> = {}, against: Record<string, string> = {};
  for (const [i, { name }] of jobs.entries()) {
    const values = { Seed: 1, ...asDrawn(drawn[name]!) };
    [sets[`plain-${name}`], against[`plain-${name}`]] = [{ ...values, Rounded: false }, mesh(`plain-${name}`)];
    if (i < ROUNDED) [sets[`rounded-${name}`], against[`rounded-${name}`]] = [values, mesh(name)];
    // What the tolerances must still tell from Infinigen's rounded bench.
    if (i < CONTROLS) for (const [label, wrong] of Object.entries(roundingControls(values))) [sets[`${label}-${name}`], against[`${label}-${name}`]] = [wrong, mesh(name)];
  }
  const made = await built(sets, (name) => ({ same: against[name]!, sameParts: ORACLE_PARTS, ...rebuiltJob(name) }));

  const kinds = new Set<string>();
  for (const [name, { same }] of Object.entries(made)) {
    const label = name.split("-")[0]!, piece = drawn[name.slice(label.length + 1)]!, numbers = piece.drawn;
    if (label !== "plain" && label !== "rounded") continue;
    if (label === "plain") {
      kinds.add(numbers.chair_dining_seat_slat_back ? `slats of ${numbers.chair_dining_seat_slat_back.slat_profile_resolution} sides` : "panel").add(baseOf(piece));
      if (numbers.base_straight) kinds.add(`stretchers ${numbers.base_straight.stretcher_increment}`);
      if (numbers.base_square) kinds.add(numbers.base_square.has_bottom_connector ? "frames with a rail" : "frames without a rail");
    }
    for (const [mine, theirs] of Object.values(same!.triangles)) assert.equal(mine, theirs, `${name}: triangles`);
    assert.ok(same!.mapped !== null, `${name} has UVs`);
  }
  // Every kind of bench that Infinigen builds is among those rebuilt as built.
  assert.deepEqual([...kinds].sort(), ["frames", "frames with a rail", "frames without a rail", "grid", "legs", "panel", "slats of 24 sides", "slats of 4 sides", "stretchers 0", "stretchers 1", "stretchers 2"]);
  const furthest = furthestApart(made), { plain, rounded } = furthest;
  t.diagnostic(`${jobs.length} benches rebuilt as built and ${ROUNDED} rounded. Without the bevels a point is at most ${plain!.points.toExponential(1)} m off and a UV ${plain!.mapped.toExponential(1)}; with them a point ${rounded!.points.toExponential(2)} m and a UV ${rounded!.maps.toExponential(2)} m`);
  const metrics = rebuiltMetrics(furthest, SAME);
  assert.deepEqual(parityProblems(metrics, GAPS.filter(({ name }) => metrics.some((metric) => metric.name === name))), []);
  t.diagnostic(`${CONTROLS} ${controlsMiss(furthest, "benches")}`);
}));

test("left to its Seed, benches are as Infinigen's; a box, a bench without legs, one twice the size, a chair and benches all alike are not", { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async (t: test.TestContext) => {
  const { directory, jobs, drawn, mesh } = await oracle();
  const set = (label: string, count: number, extra: (i: number) => Values) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`${label}-${i}`, { Seed: SEED + i, ...extra(i) }]));
  // Another piece of furniture: Infinigen's dining chairs, which have a bench's seat and back.
  const chairs = Array.from({ length: 6 }, (_, i) => ({ name: `chair-${i}`, source: "chair" as const, seed: ORACLE_SEED + i }));
  await runOracle(directory, chairs);
  const measured = {
    ...await measureFurniture(directory, [
      ...jobs.map(({ name }, i) => ({ name: `oracle-${i}`, kind: "bench" as const, mesh: mesh(name), parts: ORACLE_PARTS })),
      ...chairs.map(({ name }) => ({ name, kind: "bench" as const, mesh: mesh(name), parts: ORACLE_PARTS })),
      ...Array.from({ length: 6 }, (_, i) => ({ name: `box-${i}`, kind: "bench" as const, control: "box" as const, size: [DEPTH, WIDTH, 0.9 + 0.02 * i], parts: { bench: [] } })),
    ]),
    ...await built({
      ...set("ours", SEEDS, () => ({})), ...set("legless", 6, () => ({})),
      // What must not pass: twice the size, and every bench alike.
      ...set("twice", 12, () => ({ Scale: 2 })), ...set("alike", 12, () => ({ Variety: 0 })),
    }, (name) => (name.startsWith("legless-") ? { parts: { bench: SLOTS.slice(0, 3), legs: ["Bench Legs"] }, without: ["legs"] } : {})),
  };
  const of = (label: string) => Object.entries(measured).filter(([name]) => name.startsWith(`${label}-`))
    .sort(([a], [b]) => Number(a.split("-")[1]) - Number(b.split("-")[1])).map(([, value]) => value) as Measured[];

  for (const label of ["oracle", "ours"]) {
    for (const [i, { unassigned, mapped, metrics }] of of(label).entries()) assert.deepEqual([unassigned, mapped.bench, metrics.open, metrics.legs! >= 2], [0, true, 0, true], `${label} ${i}: all of it a bench with UVs, closed, on legs`);
  }
  for (const { bottom } of of("ours")) assert.ok(Math.abs(bottom) < 1e-6, `stands on the floor: ${bottom}`);
  // The oracle's own benches are told apart by their measures as its generator built them.
  for (const [i, { metrics }] of of("oracle").entries()) assert.equal(standsOn(metrics), baseOf(drawn[`oracle-${i}`]!), `the oracle's bench ${i} stands on what its generator drew`);

  const names = Object.keys(of("oracle")[0]!.metrics).filter((name) => !UNJUDGED.includes(name));
  const judge = judgeFurniture(of("oracle"), 1, SEEDS, names);
  const controls = ["box", "legless", "twice", "chair", "alike"];
  const sets = Object.fromEntries(["ours", ...controls].map((label) => [label, judge(of(label))]));
  const average = (label: string, name: string) => mean(of(label).map(({ metrics }) => metrics[name]!));
  for (const [i, { name, limit }] of sets.ours!.entries()) {
    t.diagnostic(`${name}: oracle ${average("oracle", name).toPrecision(4)}, ours ${average("ours", name).toPrecision(4)}; off by ${sets.ours![i]!.value.toFixed(2)}, limit ${limit.toFixed(2)}; `
      + controls.map((label) => `${label} ${sets[label]![i]!.value.toFixed(2)}`).join(", "));
  }
  assert.deepEqual(parityProblems(sets.ours!, GAPS.filter(({ name }) => names.includes(name))), []);

  // 24 benches say little about how often a seed picks what. The group's draws are known without building: they are
  // the built benches' own, and over many seeds they come as often as Infinigen's code draws them (chair.py: four
  // legs for 0.45 of the benches, frames for 0.15 and the grid for 0.4; a panel for 2 backs in 5, square slats for 1
  // slat back in 3, each kind of stretcher a third, and a rail along the floor for 2 pairs of frames in 3).
  for (const [i, { metrics }] of of("ours").entries()) {
    const { base, panel, square, stretchers, rail, legs } = drawnBy(SEED + i);
    assert.deepEqual([standsOn(metrics), metrics.legs, metrics.backPieces === 1, metrics.slatTriangles === 180, metrics.stretchers, metrics.loops], [base, legs, panel, square, stretchers, rail ? 2 : 0], `bench ${i} is what its seed draws`);
  }
  const counted = Array.from({ length: COUNTED }, (_, seed) => drawnBy(seed)), share = <T>(all: T[], is: (one: T) => boolean) => all.filter(is).length / all.length;
  const onLegs = counted.filter(({ base }) => base === "legs"), onFrames = counted.filter(({ base }) => base === "frames");
  const shares = {
    "four legs": [share(counted, ({ base }) => base === "legs"), 0.45], "two frames": [share(counted, ({ base }) => base === "frames"), 0.15], "a grid of legs": [share(counted, ({ base }) => base === "grid"), 0.4],
    "a panel back": [share(counted, ({ panel }) => panel), 0.4], "square slats": [share(counted.filter(({ panel }) => !panel), ({ square }) => square), 1 / 3],
    "no stretchers": [share(onLegs, ({ stretchers }) => stretchers === 0), 1 / 3], "stretchers round": [share(onLegs, ({ stretchers }) => stretchers === 4), 1 / 3], "a rail along the floor": [share(onFrames, ({ rail }) => rail), 2 / 3],
  };
  t.diagnostic(`over ${COUNTED} seeds: ${Object.entries(shares).map(([name, [mine, theirs]]) => `${name} ${mine!.toFixed(4)} (${theirs!.toFixed(4)})`).join(", ")}`);
  for (const [name, [mine, theirs]] of Object.entries(shares)) assert.ok(Math.abs(mine! / theirs! - 1) < 0.02, `${name}: ${mine} over ${COUNTED} seeds, ${theirs} as Infinigen draws`);

  const missed = (label: string) => sets[label]!.filter(({ value, limit }) => value > limit).map(({ name }) => name);
  for (const [label, expected] of Object.entries({
    box: ["seatHeight", "seatThickness", "backHeight", "legs", "triangles"],
    legless: ["legs", "standX", "standY", "girthLow", "girthHigh", "reachLow", "reachHigh"],
    twice: ["height", "seatHeight", "seatDepth", "seatWidth", "backHeight"],
    chair: ["seatWidth", "backWidth"],
    alike: ["seatDepth", "seatWidth", "frontBow", "rearBow"],
  })) {
    assert.deepEqual(expected.filter((name) => !missed(label).includes(name)), [], `${label} must miss`);
  }
}));

test(`left to its Seed, nothing that any of ${FITTED_SEEDS} benches stands on is above its seat's upper face; with Legs Under Seat off it is on Seeds ${SHOWN.join(", ")} and on benches of Infinigen's own`, { skip: skip || oracleMissing, timeout: TIMEOUT }, warm(async (t: test.TestContext) => {
  t.diagnostic(await underSeat(built, FITTED_SEEDS, SHOWN, "benches"));
  // The oracle ends every base half the seat's thickness below the seat's corners: the measure has to find that on its benches.
  const { directory, jobs, mesh } = await oracle();
  const theirs = Object.values(await measureFurniture(directory, jobs.map(({ name }) => ({ name, kind: "bench" as const, mesh: mesh(name), parts: ORACLE_PARTS, through: true })))).map(({ through }) => through!);
  const showing = theirs.filter((through) => through > 0);
  t.diagnostic(`${showing.length} of the oracle's ${theirs.length} benches have what they stand on above the seat's upper face, by ${(Math.max(...theirs) * 1000).toFixed(1)} mm at the most`);
  more(showing.length, 0, "the oracle's benches that show what they stand on");
}));
