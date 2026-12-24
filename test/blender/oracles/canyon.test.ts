// The Canyon group (docs/geometry-nodes.md#canyon) against its oracle, the Infinigen canyon preset run by the pinned
// A.N.T. Landscape add-on, by docs/oracle-parity.md. Both run as producer steps over the same sizes and seeds and are
// measured on their height fields by relief-measure.ts, which also holds the tests every sheet group has. Runs with
// BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER; the oracle also needs `bun scripts/fetch-world-sources.ts`.
// One difference to the oracle is decided (the owner, 2026-12-24): the source's floor is one pattern for every seed,
// and the group's another for each. The comparison runs on the group as it is, and the last test checks that seeds
// differ in their floor's steps and, without turbulence and terraces, in nothing else.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import type { GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import { seeded } from "../../../src/seeded.ts";
import type { KnownGap } from "../../oracle-parity.ts";
import { field, mean, measure, reliefOracle, type Field, type Measure } from "./relief-measure.ts";

/**
 * What tells a canyon: its heights and slopes, how much of it is level (treads and floor), its roughness, its outline
 * from left to right (a rim, ridges, the floor, a rim) and from front to back, the level of its two edges, how much
 * of every row lies well below them, and how rough its lowest quarter is, which is where the floor's steps lie.
 */
const MEASURES: readonly Measure[] = ["heights", "slopes", "flats", "roughness", "columns", "rows", "edges", "floor", "lowland"];
/** What the other reliefs miss: every measure but the low ground's roughness, which was not looked at for them. */
const SHAPE = MEASURES.filter((one) => one !== "lowland");
/** Numbers over their limit, each with the issue that closes it (docs/oracle-parity.md). */
const GAPS: KnownGap[] = [];
/** The group was first looked at on seeds 1 to 4, and set on seeds 1000 to 1199. */
const canyon = await reliefOracle("Canyon", "Infinigen Canyon", MEASURES);
const { skip, timeout, run, fields, measured, tool, sheet, node } = canyon;

canyon.compare("landforms", GAPS);

canyon.controls("a flat plane, a dome, a smooth trough, a canyon turned over or round, other reliefs and wrong settings miss the limits", async (size, some, each, own) => [
  ["a flat plane", each(() => 0), MEASURES],
  ["a dome", each((x, y) => size.Height * Math.sqrt(Math.max(0, 1 - (2 * x - 1) ** 2 - (2 * y - 1) ** 2))), ["heights", "flats", "roughness", "columns", "rows", "edges", "floor"]],
  // Rims and a floor without ridges, steps and terraces, a little deeper with each seed.
  ["a smooth trough", each((x, _, seed) => size.Height * (0.3 + (0.2 + 0.01 * (seed % 8)) * Math.cos(2 * Math.PI * x))), ["slopes", "roughness", "columns", "edges"]],
  ["a canyon turned upside down", measured(own.map((made) => ({ ...made, rows: made.rows.map((row) => row.map((h) => size.Height - h)) })), size), ["heights", "columns", "rows", "edges", "floor"]],
  ["a canyon turned a quarter round", measured(own.map((made) => ({ ...made, rows: made.rows[0]!.map((_, x) => made.rows.map((row) => row[x]!)) })), size), ["rows", "edges", "floor"]],
  ["Terrain", measured(await fields("Terrain", size, sheet(size), some), size), SHAPE],
  ["Mesa", measured(await fields("Mesa", size, sheet(size), some), size), SHAPE],
  ["the mountain preset", await tool("Infinigen Mountain", size, some), ["slopes", "flats", "roughness", "columns", "rows", "edges", "floor"]],
  ["the river preset", await tool("Infinigen River", size, some), ["heights", "roughness", "columns", "rows", "edges"]],
  ["no distortion", measured(await node(size, { Distortion: 0 }, some), size), ["heights", "roughness", "columns", "rows", "floor"]],
  // Without a floor the low ground is the smooth bottom of the wave, which lies as low and nearly as level
  // (asset-tooling#1376): only its roughness tells it.
  ["no floor", measured(await node(size, { Floor: 0, "Floor Relief": 0 }, some), size), ["lowland"]],
  ["a level floor", measured(await node(size, { "Floor Relief": 0 }, some), size), ["flats"]],
  ["no rims", measured(await node(size, { "Edge Falloff": 0 }, some), size), ["heights", "flats", "rows", "edges"]],
  ["rims twice as high", measured(await node(size, { Rim: 0.5 }, some), size), ["heights", "columns", "rows", "edges", "floor"]],
  ["no terraces", measured(await node(size, { Terraces: 0 }, some), size), ["flats"]],
  ["twice the features", measured(await node(size, { Features: 2 }, some), size), ["slopes", "roughness"]],
  ["one octave", measured(await node(size, { Octaves: 1 }, some), size), ["roughness"]],
]);

canyon.repeatable(0.3, [["Canyon Wall", [0.295, 0.275, 0.235, 1]], ["Canyon Floor", [0.42, 0.36, 0.27, 1]]]);

test("every setting does what it names", { skip, timeout }, async () => {
  const base = { Seed: 11, Width: 40, Depth: 24, Height: 9, Detail: 0.5 };
  // The ridges alone: no turbulence, floor, rims, terraces or cut.
  const bare = { Distortion: 0, Floor: 0, "Floor Relief": 0, "Edge Falloff": 0, Terraces: 0, Plateau: 1 };
  const made = async (values: Record<string, GeometryNodeValue> = {}) => field((await run("Canyon", { ...base, ...values })).glb.path);
  const [plain, coarse, ridges, fine, stepped, filled, uneven, cut, open, high, calm, mild] = await Promise.all([
    made(), made({ Detail: 2 }), made(bare), made({ ...bare, Features: 2 }), made({ ...bare, Terraces: 6 }), made({ ...bare, Floor: 0.3 }), made({ ...bare, Floor: 0.3, "Floor Relief": 1 }),
    made({ ...bare, Plateau: 0.6 }), made({ "Edge Falloff": 0 }), made({ Rim: 0.5 }), made({ Octaves: 1 }), made({ Distortion: 0.5 }),
  ]);
  for (const [name, { rows, up, width, depth }] of Object.entries({ plain, coarse, ridges, fine, stepped, filled, uneven, cut, open, high, calm, mild })) {
    const heights = rows.flat();
    assert.ok(Math.abs(width - 40) < 1e-3 && Math.abs(depth - 24) < 1e-3, `${name}: ${width} by ${depth} m`);
    assert.ok(Math.abs(Math.min(...heights)) < 1e-3 && Math.abs(Math.max(...heights) - 9) < 1e-3, `${name} fits its height`);
    assert.ok(up, `${name} faces the sky`);
  }
  assert.deepEqual([plain.rows.length, plain.rows[0]!.length, coarse.rows.length, coarse.rows[0]!.length], [49, 81, 13, 21], "Detail sets the points");

  // The ridges are the source's wave, where the source has it: a sine along X whose phase a sine along Y moves. On the
  // add-on's sheet of 2 a turn takes 1.5 along X and 1.875 along Y, and the middle lies a quarter turn back along Y.
  const wave = (features: number) => (x: number, y: number) => 0.5 - 0.5 * Math.sin(Math.sin(2 * Math.PI * ((x * features) / 20 / 1.5) + Math.sin(2 * Math.PI * ((y * features) / 20 / 1.875 - 0.25))));
  /** A formula's sheet fitted to the height as the group fits its own: `relief(x, y)` in metres from the middle. */
  const fitted = (relief: (x: number, y: number) => number) => {
    const raw = plain.rows.map((row, j) => row.map((_, i) => relief(i * 0.5 - 20, j * 0.5 - 12))), low = Math.min(...raw.flat()), high = Math.max(...raw.flat());
    return raw.map((row) => row.map((r) => ((r - low) / (high - low)) * 9));
  };
  const off = ({ rows }: Field, formula: number[][]) => Math.max(...rows.flatMap((row, j) => row.map((h, i) => Math.abs(h - formula[j]![i]!))));
  assert.ok(off(ridges, fitted(wave(1))) < 2e-3, `the ridges are ${off(ridges, fitted(wave(1)))} m off the wave`);
  assert.ok(off(fine, fitted(wave(2))) < 2e-3, `twice the features are ${off(fine, fitted(wave(2)))} m off the wave at twice the fineness`);
  // Terraces: a notch in every step, as the source cuts them, in as many steps as the seed draws for both.
  const steps = (6 * Math.floor(seeded(11, 0, 26, 6, 12))) / 8.5, notched = (u: number) => u - (Math.PI / 10 / steps) * Math.abs(Math.sin(Math.PI * steps * u));
  assert.ok(off(stepped, fitted((x, y) => notched(wave(1)(x, y)))) < 2e-3, `${steps} terraces are ${off(stepped, fitted((x, y) => notched(wave(1)(x, y))))} m off`);
  // Floor fills the ground up to its level, Floor Relief steps it, and Plateau cuts the top: the shares of the sheet
  // at the lowest and at the highest height are the wave's below and above those levels.
  const share = (test: (u: number) => boolean) => mean(plain.rows.flatMap((row, j) => row.map((_, i) => (test(wave(1)(i * 0.5 - 20, j * 0.5 - 12)) ? 1 : 0))));
  const level = ({ rows }: Field) => [rows.flat().filter((h) => h < 1e-3).length, rows.flat().filter((h) => h > 9 - 1e-3).length].map((points) => points / rows.flat().length) as [number, number];
  assert.ok(Math.abs(level(filled)[0] - share((u) => u < 0.3)) < 0.002 && share((u) => u < 0.3) > 0.2, `a floor of 0.3 is level on ${level(filled)[0]} of the sheet, the wave lies under it on ${share((u) => u < 0.3)}`);
  assert.ok(level(uneven)[0] < level(filled)[0] / 4, `with relief the floor is stepped: ${level(uneven)[0]} of the sheet at the lowest height`);
  assert.ok(Math.abs(level(cut)[1] - share((u) => u >= 0.6)) < 0.002 && share((u) => u >= 0.6) > 0.2, `a plateau of 0.6 is level on ${level(cut)[1]} of the sheet, the wave lies above it on ${share((u) => u >= 0.6)}`);
  // The rims: both edges are level, higher with a higher Rim, and without the falloff they are not.
  const edges = ({ rows }: Field) => rows.flatMap((row) => [row[0]!, row.at(-1)!]), range = (values: number[]) => Math.max(...values) - Math.min(...values);
  assert.ok(range(edges(plain)) < 1e-3 && range(edges(open)) > 2, `the edges are level to ${range(edges(plain))} m, and ${range(edges(open))} m apart without the falloff`);
  assert.ok(edges(high)[0]! > edges(plain)[0]! + 1, `a rim of 0.5 stands at ${edges(high)[0]} m, one of 0.25 at ${edges(plain)[0]} m`);
  // Distortion breaks the ridges up, further the more of it; fewer octaves leave the ground smoother.
  const rough = (made: Field) => measure(made, 9).roughness[0]!;
  assert.ok(rough(mild) < rough(plain) - 0.3 && rough(calm) < rough(plain) - 0.3, `roughness at the finest distance: ${rough(plain)}, ${rough(mild)} at a quarter of the distortion, ${rough(calm)} with one octave`);
  // The floor's material lies where the floor shows, which is low ground, and nowhere without a floor.
  const parts = async (values: Record<string, GeometryNodeValue>) => {
    const document = await new NodeIO().readBinary(new Uint8Array(await readFile((await run("Canyon", { ...base, ...values })).glb.path)));
    return Object.fromEntries(document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives()).map((primitive) => {
      // The parts share their points: a part's own are the ones its triangles name.
      const heights = [...primitive.getIndices()!.getArray()!].map((i) => primitive.getAttribute("POSITION")!.getElement(i, [])[1]!);
      return [primitive.getMaterial()!.getName(), [Math.min(...heights), Math.max(...heights), heights.length / 3]];
    }));
  };
  const [both, none] = await Promise.all([parts({}), parts({ Floor: 0, "Floor Relief": 0 })]);
  assert.deepEqual([Object.keys(both).sort(), Object.keys(none)], [["Canyon Floor", "Canyon Wall"], ["Canyon Wall"]], "without a floor the sheet has the walls' material alone");
  assert.ok(both["Canyon Floor"]![1]! < 4.5 && both["Canyon Wall"]![1]! > 8.99 && both["Canyon Floor"]![2]! > 500, `the floor has ${both["Canyon Floor"]![2]} triangles and reaches ${both["Canyon Floor"]![1]} m`);
  const [flat, shaded] = await Promise.all([canyon.corners({ ...base, Floor: 0, "Floor Relief": 0 }), canyon.corners({ ...base, Floor: 0, "Floor Relief": 0, Smooth: true })]);
  assert.ok(shaded === 49 * 81 && flat > 2 * shaded, `${flat} corners with flat facets, ${shaded} shaded smooth`);
});

// The decided difference (the owner, 2026-12-24). Without turbulence and terraces the ridges are the same on every
// seed, so what the seeds differ in is their floor: without a floor they are the same sheet. With one its steps lie
// elsewhere on each: the ground is 0.02 to 0.03 m apart on average and up to 0.6 m (the floor is a twentieth of this
// sheet, 330 to 466 triangles, and its steps are shallow), with 25 to 45 % of the floor's triangles in common when this
// was set. Before, two seeds gave the same sheet here.
canyon.ownLayout("floor", {
  part: "Canyon Floor", still: { Width: 40, Depth: 24, Height: 9, Detail: 0.5, Distortion: 0, Terraces: 0 }, without: { Floor: 0, "Floor Relief": 0 }, least: 0.008, alike: 0.5, shared: 0.7,
});
