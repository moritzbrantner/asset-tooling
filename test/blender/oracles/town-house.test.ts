// The Town House group (asset-tooling#1249) against its oracle, the pinned French Houses file, by docs/oracle-parity.md.
// Both run as producer steps and town-house-measure.ts reads both. Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER;
// the oracle also needs `bun scripts/fetch-world-sources.ts`.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp } from "node:fs/promises";
import { runGeometryNodeGroup, type GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import { worldInputs, worldSources } from "../../../src/world-sources.ts";
import { parityProblems, type KnownGap, type ParityMetric } from "../../oracle-parity.ts";
import { measureHouse, only, quantiles, readHouse, type House, type Measured } from "./town-house-measure.ts";

const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const oracleMissing = skip || await worldInputs("French House", {}, (await worldSources()).runtime).then(() => false as const, (error: Error) => error.message);
const TIMEOUT = 1_800_000;
/**
 * Upper floors over the ground floor, each with its own seeds, fixed before the first comparison. The oracle has one
 * footprint, so floors are its only size. The group was shaped on the other three; "3 floors up" was first run when it was done.
 */
const SIZES = [
  { name: "1 floor up", up: 1, seeds: [1, 2, 3, 4, 5, 6, 7, 8] },
  { name: "2 floors up", up: 2, seeds: [101, 102, 103, 104, 105, 106, 107, 108] },
  { name: "4 floors up", up: 4, seeds: [201, 202, 203, 204, 205, 206, 207, 208] },
  { name: "3 floors up", up: 3, seeds: [301, 302, 303, 304, 305, 306, 307, 308] },
];
type Size = (typeof SIZES)[number];
/** The oracle's look as settings of the group (docs/geometry-nodes.md#town-house). Its size comes from each oracle house. */
const FRENCH = { "Window Spacing": 1.55, Jetty: 0.17, Lean: 0.08, "Roof Height": 2.26, "Roof Variation": 0.11, Overhang: 0.55, Reveal: 0.08 };
/** The floor height at which Relief 1 gives the oracle's timbers. They stand as far out on a low floor as on a high one,
 * ours by a share of the floor height, so every house of ours gets the Relief that takes the difference out. */
const FRENCH_FLOOR = 1.7;

const once = <T>(make: () => Promise<T>) => { let made: Promise<T> | undefined; return () => (made ??= make()); };
const work = once(() => mkdtemp(path.join(os.tmpdir(), "town-house-test-")));
let runs = 0;
async function run(group: string, values: Record<string, GeometryNodeValue>, replay = false) {
  const result = await runGeometryNodeGroup({ schemaVersion: 1, group, values, geometry: {} }, {
    outputDirectory: path.join(await work(), `run-${(runs += 1)}`), baseDirectory: await work(), cacheDirectory: path.join(await work(), "cache"), replay,
  });
  return result.outputs.Mesh!;
}
const townHouse = async (values: Record<string, GeometryNodeValue>) => readHouse((await run("Town House", values)).glb.path);

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
/**
 * What a house is compared by, a curve each: `openings` per floor and metre (ground and upper floors, long and gable
 * sides); `opening sizes`, quantiles of their widths and heights in metres; `share`, the openings' part of the facades;
 * `heights` of the floor lines over the whole height, then how many there are over how many there should be; `roof`, its
 * outline over the depth of the wall; `relief`, quantiles of the facade's distance to its wall in metres.
 */
function curves({ openings, lengths, share, floors, top, outline, depth, relief }: Measured, { up }: Size) {
  const rate = (gable: number, ground: boolean) => {
    const here = (side: number, storey: number) => side % 2 === gable && (storey === 0) === ground;
    const metres = lengths.flatMap((storeys, side) => storeys.filter((_, storey) => here(side, storey)));
    return metres.length ? openings.filter((o) => here(o.side, o.storey)).length / metres.reduce((sum, v) => sum + v, 0) : 0;
  };
  return {
    openings: [rate(0, true), rate(0, false), rate(1, true), rate(1, false)],
    "opening sizes": [...quantiles(openings.map((o) => o.u1 - o.u0), 5), ...quantiles(openings.map((o) => o.v1 - o.v0), 5)],
    share: [share],
    heights: [...Array.from({ length: up + 1 }, (_, i) => (floors[i] ?? 0) / top), floors.length / (up + 1)],
    roof: outline.map((width) => width / depth),
    relief: quantiles(relief, 20),
  };
}
const MEASURES = ["openings", "opening sizes", "share", "heights", "roof", "relief"] as const;

const average = (all: number[][]) => all[0]!.map((_, i) => mean(all.map((curve) => curve[i]!)));
const apart = (a: number[], b: number[]) => mean(a.map((v, i) => Math.abs(v - b[i]!)));
const variety = (all: number[][]) => mean(all.map((curve) => apart(curve, average(all)))) * Math.sqrt(all.length / (all.length - 1));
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
 * `mine` against the oracle's seeds, as in terrain.test.ts. `off`: how far apart the two averages are, at most what the
 * oracle's own halves are; a half's average strays √2 times as far as the whole's, so the limit is divided by that.
 * `variety`: how much the seeds differ from one another, within what those halves give. `triangles` per square metre of
 * facade is one-sided, at most the oracle's lightest house: the group leaves the oracle's decoration out.
 */
function against(mine: Measured[], oracle: Measured[], size: Size): ParityMetric[] {
  const [ours, theirs] = [mine, oracle].map((all) => all.map((house) => curves(house, size))) as [ReturnType<typeof curves>[], ReturnType<typeof curves>[]];
  return [...MEASURES.flatMap((name): ParityMetric[] => {
    const a = ours.map((house) => house[name]), b = theirs.map((house) => house[name]), splits = halves(b), varieties = splits.flat().map(variety), own = variety(a);
    return [
      { name: `${size.name} ${name} off`, value: apart(average(a), average(b)), limit: Math.max(...splits.map(([one, other]) => apart(average(one), average(other)))) / Math.SQRT2, bound: "max" },
      { name: `${size.name} ${name} least variety`, value: own, limit: Math.min(...varieties), bound: "min" },
      { name: `${size.name} ${name} most variety`, value: own, limit: Math.max(...varieties), bound: "max" },
    ];
  }), { name: `${size.name} triangles`, value: Math.max(...mine.map((m) => m.triangles)), limit: Math.min(...oracle.map((m) => m.triangles)), bound: "max" }];
}
const report = (title: string, metrics: ParityMetric[]) => console.log([title, ...metrics.map((m) => `  ${m.name}: ${m.value.toFixed(4)}, ${m.bound === "max" ? "at most" : "at least"} ${m.limit.toFixed(4)}`)].join("\n"));

/** Every seed's oracle house, and ours of the same width, depth, ground height and floor height. */
const housesOf = (size: Size) => once(() => Promise.all(size.seeds.map(async (Seed) => {
  const oracle = measureHouse(await readHouse((await run("French House", { Seed, Floors: size.up })).glb.path)), { floors, lengths } = oracle;
  assert.equal(floors.length, size.up + 1, `the floor lines of the oracle's seed ${Seed} are found`);
  const ground = (side: number) => lengths[side]![0]!;
  const mine = await townHouse({
    ...FRENCH, Seed, Width: (ground(0) + ground(2)) / 2, Depth: (ground(1) + ground(3)) / 2, Floors: size.up + 1,
    "Ground Height": floors[0]!, "Floor Height": (floors.at(-1)! - floors[0]!) / size.up, Relief: (FRENCH_FLOOR * size.up) / (floors.at(-1)! - floors[0]!),
  });
  return { oracle, mine };
})));
const pairs = SIZES.map(housesOf);

/**
 * Under its limit since windows go by the metre of wall, with how far, rounded down to three digits: the group spreads
 * a floor's windows evenly, where the oracle gives every window place its own chance.
 */
const GAPS: KnownGap[] = [{ name: "3 floors up openings least variety", value: 0.0539, issue: "#1413" }];

test("Town House is within French Houses' own spread, over four sizes", { skip: oracleMissing, timeout: TIMEOUT }, async () => {
  const metrics: ParityMetric[] = [];
  for (const [index, size] of SIZES.entries()) {
    const houses = await pairs[index]!();
    metrics.push(...against(houses.map(({ mine }) => measureHouse(mine)), houses.map(({ oracle }) => oracle), size));
  }
  report("Town House", metrics);
  assert.deepEqual(parityProblems(metrics, GAPS), []);
});

/**
 * Seeds the group was not shaped with (asset-tooling#1283): two more sets of eight for every size, fixed before their
 * first run. The relief is what showed the group fitted to the seeds above, so these sets hold it to the relief's
 * limits. Their other numbers are printed and not judged: eight seeds of a right copy miss an average in about one of
 * five comparisons (relief-measure.ts counted it), and 76 numbers a set would not all hold by chance alone.
 */
const FRESH: Size[] = [3000, 4000].flatMap((first) => SIZES.map(({ name, up }, index) => {
  const seeds = Array.from({ length: 8 }, (_, i) => first + index * 100 + 1 + i);
  return { name: `${name}, seeds ${seeds[0]} to ${seeds.at(-1)}`, up, seeds };
}));
const RELIEF = " relief ";
/**
 * What those seeds miss, rounded to the last digit that keeps the gap: one set of four-floor houses differs less from one
 * another than the least the oracle's do, and one average is 1 % over. The group spreads a floor's windows evenly where
 * the oracle gives every window place its own chance (asset-tooling#1413), so its houses carry more alike amounts of
 * window and frame.
 */
const FRESH_GAPS: KnownGap[] = [
  { name: "1 floor up, seeds 4001 to 4008 relief off", value: 0.00363, issue: "#1283" },
  { name: "4 floors up, seeds 4201 to 4208 relief least variety", value: 0.00063, issue: "#1283" },
];

test("Town House's relief is within French Houses' own spread on seeds it was not shaped with", { skip: oracleMissing, timeout: 2 * TIMEOUT }, async () => {
  const metrics: ParityMetric[] = [];
  for (const size of FRESH) {
    const houses = await housesOf(size)();
    metrics.push(...against(houses.map(({ mine }) => measureHouse(mine)), houses.map(({ oracle }) => oracle), size));
  }
  report("Town House, fresh seeds", metrics);
  console.log(["Not judged on fresh seeds:", ...parityProblems(metrics.filter(({ name }) => !name.includes(RELIEF)))].join("\n  "));
  assert.deepEqual(parityProblems(metrics.filter(({ name }) => name.includes(RELIEF)), FRESH_GAPS), []);
});

/** The house with every height moved: `at` maps a height to another. */
const moved = (house: House, at: (y: number) => number): House => ({ ...house, points: house.points.map(([x, y, z]) => [x!, at(y!), z!]) });
function box(width: number, height: number, depth: number): House {
  const points = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [(i & 1 ? 0.5 : -0.5) * width, i & 2 ? height : 0, (i & 4 ? 0.5 : -0.5) * depth]);
  const faces = [[0, 1, 3], [0, 3, 2], [5, 4, 6], [5, 6, 7], [4, 0, 2], [4, 2, 6], [1, 5, 7], [1, 7, 3], [2, 3, 7], [2, 7, 6]];
  return { points, faces, slots: faces.map(() => "Wall") };
}

test("a box, a house without openings, shifted floors, painted-on timbers and a steep roof miss the limits", { skip: oracleMissing, timeout: TIMEOUT }, async () => {
  const size = SIZES[1]!, houses = await pairs[1]!(), oracle = houses.map((pair) => pair.oracle);
  const made = (change: (mine: House, floors: number[], top: number) => House) => houses.map(({ mine, oracle: { floors, top } }) => measureHouse(change(mine, floors, top)));
  // The first floor line half a metre up, the top one where it was.
  const shifted = (floors: number[]) => (y: number) => { const [low, high] = [floors[0]!, floors.at(-1)!]; return y < low ? (y * (low + 0.5)) / low : y < high ? high - ((high - y) * (high - low - 0.5)) / (high - low) : y; };
  const controls: [string, Measured[], readonly (typeof MEASURES)[number][]][] = [
    ["a plain box", made((_, __, top) => box(5.86, top, 2.8)), MEASURES],
    ["no openings", made((mine) => only(mine, (slot) => !["Glass", "Door", "Frame"].includes(slot))), ["openings", "opening sizes", "share"]],
    ["shifted floors", made((mine, floors) => moved(mine, shifted(floors))), ["heights"]],
    ["a steep roof", made((mine, floors) => moved(mine, (y) => Math.max(y, floors.at(-1)! + (y - floors.at(-1)!) * 1.5))), ["heights"]],
    ["painted-on timbers", made((mine) => only(mine, (slot) => slot !== "Trim" && slot !== "Frame")), ["relief"]],
  ];
  for (const [name, measured, missed] of controls) {
    const metrics = against(measured, oracle, size);
    report(name, metrics);
    const problems = parityProblems(metrics);
    for (const measure of missed) assert.ok(problems.some((problem) => problem.startsWith(`${size.name} ${measure} off`)), `${name} misses the ${measure}: ${problems.join("; ")}`);
  }
});

/** A house at the scale the measure's distances are set for: upper floors 1.7 m high. */
const scaled = (house: House, floorHeight: number): House => ({ ...house, points: house.points.map((p) => p.map((v) => (v * 1.7) / floorHeight)) });

test("every opening is whole and clear of corners and floor lines, and the walls have no other holes", { skip, timeout: TIMEOUT }, async () => {
  const cases: (Record<string, number> & { Seed: number })[] = [
    { Seed: 1 }, { Seed: 2, Width: 14, Depth: 9, Floors: 5 }, { Seed: 3, Width: 4, Depth: 3, Floors: 2, "Window Spacing": 0.8 },
    { Seed: 4, Windows: 1, "Gable Windows": 1, "Wide Windows": 1 }, { Seed: 5, Jetty: 0, Lean: 0 }, { Seed: 6, Lean: 0.1, Jetty: 0.6, "Floor Height": 3.4, "Ground Height": 4.5 },
  ];
  const houses = await Promise.all(cases.map(async (values) => scaled(await townHouse(values), values["Floor Height"] ?? 2.7)));
  /** The floor lines asked for, at the measure's scale. */
  const lines = ({ Floors = 3, "Ground Height": ground = 3, "Floor Height": floor = 2.7 }: Record<string, number>) => Array.from({ length: Floors }, (_, i) => ((ground + i * floor) * 1.7) / floor);
  for (const [index, house] of houses.entries()) {
    const { openings, holes, cut } = measureHouse(house, lines(cases[index]!)), label = JSON.stringify(cases[index]);
    assert.equal(holes, 0, `${label}: ${holes} cells of wall are open`);
    assert.equal(cut, 0, `${label}: ${cut} openings are cut`);
    assert.equal(openings.filter((o) => o.door).length, 1, `${label}: one door`);
    assert.ok(openings.some((o) => !o.door), `${label}: windows`);
  }
  // The check sees windows slid over a floor line or a corner, frames left out, and a missing piece of wall.
  const house = houses[0]!, isWindow = (face: number) => ["Glass", "Frame"].includes(house.slots[face]!), slid = new Set(house.faces.flatMap((face, i) => (isWindow(i) ? face : [])));
  for (const [what, across, up] of [["a floor line", 0, 0.5], ["a corner", 1, 0]] as const) {
    const moved = house.points.map(([x, y, z], i) => (slid.has(i) ? [x! + across, y! + up, z!] : [x!, y!, z!]));
    assert.ok(measureHouse({ ...house, points: moved }, lines({})).cut > 0, `windows over ${what} are cut`);
  }
  assert.ok(measureHouse(only(house, (slot) => slot !== "Frame"), lines({})).cut > 0, "openings without a frame are cut");
  const wall = house.slots.lastIndexOf("Ground Wall");
  assert.ok(measureHouse(only(house, (_, face) => face !== wall), lines({})).holes > 0, "a missing piece of wall is a hole");
});

test("the same seed gives the same bytes, another seed another house", { skip, timeout: TIMEOUT }, async () => {
  const [first, again, other] = await Promise.all([run("Town House", { Seed: 7 }), run("Town House", { Seed: 7 }, true), run("Town House", { Seed: 8 })]);
  assert.equal(again.glb.sha256, first.glb.sha256);
  assert.equal(again.sidecar.sha256, first.sidecar.sha256);
  const [a, b] = (await Promise.all([first, other].map(({ glb }) => readHouse(glb.path)))).map((house) => measureHouse(scaled(house, 2.7)).openings.map((o) => [o.side, o.storey, o.door, o.u0.toFixed(1), o.u1.toFixed(1)].join()).sort());
  assert.notDeepEqual(a, b, "the openings moved");
});

test("every part has its material slot, and settings do what they name", { skip, timeout: TIMEOUT }, async () => {
  const base = { Seed: 11, Width: 10, Depth: 5, Floors: 3, "Ground Height": 3.2, "Floor Height": 2.7, "Roof Variation": 0, Lean: 0, Jetty: 0.3 };
  const made = (values: Record<string, GeometryNodeValue> = {}) => townHouse({ ...base, ...values });
  const [plain, single, dense, bare, tall] = await Promise.all([made(), made({ Floors: 1 }), made({ "Window Spacing": 1.4 }), made({ Windows: 0, "Gable Windows": 0 }), made({ "Roof Height": 5 })]);
  const SHELL = ["Door", "Frame", "Glass", "Ground Wall", "Roof", "Trim", "Wall"], slots = (house: House) => [...new Set(house.slots)].sort();
  assert.deepEqual(slots(plain), [...SHELL, "Chimney", "Dormer Roof", "Flowers", "Leaves", "Planter", "Stone"].sort());
  // Each of the five kinds of detail has a setting that takes it away, and more of it is more triangles of its slot.
  const count = (house: House, slot: string) => house.slots.filter((made) => made === slot).length;
  const shell = await made({ "Tile Course": 0, Dormers: 0, Chimneys: 0, Stones: 0, "Flower Boxes": 0 });
  assert.deepEqual(slots(shell), SHELL);
  for (const [values, slot] of [[{ "Tile Course": 0.2 }, "Roof"], [{ Dormers: 6 }, "Dormer Roof"], [{ Chimneys: 3 }, "Chimney"], [{ Stones: 3 }, "Stone"], [{ "Flower Boxes": 1 }, "Planter"]] as const) {
    const more = await made(values);
    assert.ok(count(more, slot) > count(plain, slot) && count(plain, slot) > count(shell, slot), `${slot}: ${count(more, slot)} triangles for ${JSON.stringify(values)}, ${count(plain, slot)} as given, ${count(shell, slot)} without`);
  }
  const close = (value: number, wanted: number, what: string, within = 0.03) => assert.ok(Math.abs(value - wanted) < within, `${what}: ${value} m, not ${wanted} m`);
  const span = (house: House, slot: string, axis: number) => { const at = house.faces.flatMap((face, i) => (house.slots[i] === slot ? face.map((p) => house.points[p]![axis]!) : [])); return at.reduce((m, v) => Math.max(m, v), -Infinity) - at.reduce((m, v) => Math.min(m, v), Infinity); };
  close(span(plain, "Ground Wall", 0), 10, "Width");
  close(span(plain, "Ground Wall", 2), 5, "Depth");
  close(span(plain, "Ground Wall", 1), 3.2, "Ground Height");
  close(span(plain, "Wall", 0), 10.6, "Width with the jetty");
  // The chimneys stand higher: the roof's own top is its ridge.
  const top = (house: House) => house.faces.flatMap((face, i) => (house.slots[i] === "Roof" ? face.map((p) => house.points[p]![1]!) : [])).reduce((m, v) => Math.max(m, v), 0), bottom = plain.points.reduce((m, p) => Math.min(m, p[1]!), Infinity);
  close(bottom, 0, "the ground");
  close(top(plain), 3.2 + 2 * 2.7 + 3.6, "Roof Height");
  close(top(tall), 3.2 + 2 * 2.7 + 5, "a taller roof");
  close(top(single), 3.2 + 3.6, "one floor");
  const doors = plain.faces.flatMap((face, i) => (plain.slots[i] === "Door" ? face : [])).map((p) => plain.points[p]![2]!);
  assert.ok(doors.length > 0 && doors.every((z) => z > 0), "the door is in the front, +Z");
  const windows = (house: House) => measureHouse(scaled(house, 2.7)).openings.filter((o) => !o.door).length;
  assert.equal(windows(bare), 0, "no windows");
  assert.ok(windows(dense) > windows(plain), "closer windows are more windows");
});
