// The River group (docs/geometry-nodes.md#river) against its oracle, the Infinigen river preset run by the pinned A.N.T.
// Landscape add-on, by docs/oracle-parity.md. Both run as producer steps over the same sizes and seeds and are measured
// on their height fields by relief-measure.ts, which also holds the tests every sheet group has. Runs with
// BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER; the oracle also needs `bun scripts/fetch-world-sources.ts`.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import type { GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import { seeded } from "../../../src/seeded.ts";
import type { KnownGap } from "../../oracle-parity.ts";
import { field, measure, reliefOracle, type Field, type Measure } from "./relief-measure.ts";

/**
 * What tells a river valley: its heights, slopes and roughness, its outline from left to right, and its channel. The
 * channel is a bed that stays low all along, banks that stand above it on both sides, where the course lies and how far
 * it moves sideways.
 */
const MEASURES: readonly Measure[] = ["heights", "slopes", "roughness", "columns", "bed", "section", "course", "sway"];
/** Numbers over their limit, each with the issue that closes it (docs/oracle-parity.md). */
const GAPS: KnownGap[] = [];
/** The group was first looked at on seeds 1 to 4, and set on seeds 1000 to 1599. */
const river = await reliefOracle("River", "Infinigen River", MEASURES);
const { skip, timeout, run, fields, measured, tool, sheet, node } = river;

river.compare("landforms", GAPS);

river.controls("a flat plane, a dome, a straight valley, a river turned over or round, other reliefs and wrong settings miss the limits", async (size, some, each, own) => [
  ["a flat plane", each(() => 0), MEASURES],
  ["a dome", each((x, y) => size.Height * Math.sqrt(Math.max(0, 1 - (2 * x - 1) ** 2 - (2 * y - 1) ** 2))), MEASURES],
  // The river's own wave without its swings and terraces, a little to the left or right with each seed.
  ["a straight valley", each((x, _, seed) => size.Height * Math.min(1, Math.abs(2 * x - 1 + 0.01 * ((seed % 8) - 3.5)))), ["heights", "slopes", "roughness", "section", "sway"]],
  ["a river turned upside down", measured(own.map((made) => ({ ...made, rows: made.rows.map((row) => row.map((h) => size.Height - h)) })), size), ["heights", "columns", "bed", "section", "course", "sway"]],
  ["a river turned a quarter round", measured(own.map((made) => ({ ...made, rows: made.rows[0]!.map((_, x) => made.rows.map((row) => row[x]!)) })), size), ["columns", "bed", "section", "course", "sway"]],
  ["Terrain", measured(await fields("Terrain", size, sheet(size), some), size), MEASURES],
  ["Cliff", measured(await fields("Cliff", size, sheet(size), some), size), MEASURES],
  ["the mountain preset", await tool("Infinigen Mountain", size, some), MEASURES],
  ["the canyon preset", await tool("Infinigen Canyon", size, some), ["heights", "slopes", "roughness", "columns", "bed", "section", "sway"]],
  ["no meander", measured(await node(size, { Meander: 0 }, some), size), ["slopes", "roughness", "sway"]],
  ["twice the meander", measured(await node(size, { Meander: 2 }, some), size), ["slopes", "roughness", "sway"]],
  ["no terraces", measured(await node(size, { Terraces: 0 }, some), size), ["heights", "slopes", "section"]],
  ["two channels", measured(await node(size, { Channels: 2 }, some), size), ["slopes", "columns", "section", "course", "sway"]],
  ["a bed six metres wide", measured(await node(size, { "Bed Width": 6 }, some), size), ["heights", "bed", "section"]],
  ["four times the bends", measured(await node(size, { Bends: 8 }, some), size), ["roughness", "sway"]],
  ["one octave", measured(await node(size, { Octaves: 1 }, some), size), ["roughness"]],
]);

river.repeatable(0.3, [["River Bank", [0.295, 0.275, 0.235, 1]], ["River Bed", [0.19, 0.185, 0.17, 1]]]);

test("every setting does what it names", { skip, timeout }, async () => {
  const base = { Seed: 11, Width: 40, Depth: 24, Height: 9, Detail: 0.5 }, straight = { Meander: 0, Terraces: 0 };
  const made = async (values: Record<string, GeometryNodeValue> = {}) => field((await run("River", { ...base, ...values })).glb.path);
  const [plain, coarse, level, even, stepped, two, bedded, far, calm, busy] = await Promise.all([
    made(), made({ Detail: 2 }), made({ Meander: 0 }), made(straight), made({ Meander: 0, Terraces: 3 }), made({ ...straight, Channels: 2 }), made({ ...straight, "Bed Width": 8 }),
    made({ Meander: 2 }), made({ Octaves: 1 }), made({ Bends: 8 }),
  ]);
  for (const [name, { rows, up, width, depth }] of Object.entries({ plain, coarse, level, even, stepped, two, bedded, far, calm, busy })) {
    const heights = rows.flat();
    assert.ok(Math.abs(width - 40) < 1e-3 && Math.abs(depth - 24) < 1e-3, `${name}: ${width} by ${depth} m`);
    assert.ok(Math.abs(Math.min(...heights)) < 1e-3 && Math.abs(Math.max(...heights) - 9) < 1e-3, `${name} fits its height`);
    assert.ok(up, `${name} faces the sky`);
  }
  assert.deepEqual([plain.rows.length, plain.rows[0]!.length, coarse.rows.length, coarse.rows[0]!.length], [49, 81, 13, 21], "Detail sets the points");
  // Without meander every row is the same, and without terraces the slopes are even: 9 m at a crest, 0 on the course.
  const uneven = ({ rows }: Field) => Math.max(...rows[0]!.map((_, x) => Math.max(...rows.map((row) => row[x]!)) - Math.min(...rows.map((row) => row[x]!))));
  assert.ok(uneven(level) < 1e-3 && uneven(plain) > 2, `without meander every row is the same: ${uneven(level)} m, with it ${uneven(plain)} m`);
  const off = ({ rows }: Field, height: (x: number) => number) => Math.max(...rows[0]!.map((h, x) => Math.abs(h - height(x))));
  assert.ok(off(even, (x) => (9 * Math.abs(x - 40)) / 40) < 1e-3, `one valley with even slopes is ${off(even, (x) => (9 * Math.abs(x - 40)) / 40)} m off`);
  assert.ok(off(two, (x) => (9 * Math.abs((x % 40) - 20)) / 20) < 1e-3, "two channels lie a quarter of the width from either side, with a crest between them");
  assert.ok(off(bedded, (x) => (9 * Math.max(0, Math.abs(x - 40) - 8)) / 32) < 1e-3, "a bed of 8 m is level for 4 m to either side of the course");
  // Terraces: the slope is stepped as the source steps it, in as many terraces as the seed draws for both.
  const terraces = (3 * seeded(11, 0, 14, 1, 1.5)) / 1.25, step = (w: number) => w + ((Math.PI / 20) * Math.sin(2 * Math.PI * terraces * w)) / terraces;
  assert.ok(off(stepped, (x) => (9 * step(Math.abs(x - 40) / 40)) / step(1)) < 2e-3, `${terraces} terraces are ${off(stepped, (x) => (9 * step(Math.abs(x - 40) / 40)) / step(1))} m off`);
  // Meander moves the course, further the more of it; more bends turn it more often; fewer octaves leave it smoother.
  const course = ({ rows }: Field) => rows.map((row) => row.indexOf(Math.min(...row)) * 0.5 - 20);
  const reach = (made: Field) => Math.max(...course(made).map(Math.abs));
  assert.ok(reach(level) === 0 && reach(plain) > 1 && reach(far) > 1.5 * reach(plain), `the course strays ${reach(plain)} m, and ${reach(far)} m with twice the meander`);
  const turns = (made: Field) => { const steps = course(made).slice(1).map((x, y) => Math.sign(x - course(made)[y]!)).filter((s) => s !== 0); return steps.filter((s, i) => i > 0 && s !== steps[i - 1]).length; };
  assert.ok(turns(busy) > 1.5 * turns(plain), `the course turns ${turns(plain)} times, and ${turns(busy)} times with four times the bends`);
  const fine = (made: Field) => measure(made, 9).roughness[0]!;
  assert.ok(fine(calm) < fine(plain) - 0.3, `one octave is smoother at the finest distance: ${fine(calm)} against ${fine(plain)}`);
  // Twice the width with twice the channels carries on the same valley: its left half is the narrower one.
  const wide = await made({ Width: 80, Channels: 2 }), left = wide.rows.map((row) => row.slice(0, 81));
  const apart = Math.max(...plain.rows.flatMap((row, y) => row.map((h, x) => Math.abs(h - left[y]![x]!))));
  assert.ok(wide.rows[0]!.length === 161 && apart < 0.05, `the left half of the wider valley is ${apart} m off`);
  // The bed's material lies under Bed Level, the banks' above it, to within what a facet rises: 0.75 m here.
  const RISE = 0.75;
  const parts = async (values: Record<string, GeometryNodeValue>) => {
    const document = await new NodeIO().readBinary(new Uint8Array(await readFile((await run("River", { ...base, ...values })).glb.path)));
    return Object.fromEntries(document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives()).map((primitive) => {
      // The parts share their points: a part's own are the ones its triangles name.
      const heights = [...primitive.getIndices()!.getArray()!].map((i) => primitive.getAttribute("POSITION")!.getElement(i, [])[1]!);
      return [primitive.getMaterial()!.getName(), [Math.min(...heights), Math.max(...heights)]];
    }));
  };
  const [low, half, none] = await Promise.all([parts({}), parts({ "Bed Level": 0.5 }), parts({ "Bed Level": 0 })]);
  assert.deepEqual([Object.keys(low).sort(), Object.keys(none)], [["River Bank", "River Bed"], ["River Bank"]], "a bed level of 0 leaves the banks' material alone");
  assert.ok(low["River Bed"]![1]! < 0.9 + RISE && low["River Bank"]![0]! > 0.9 - RISE && low["River Bank"]![1]! > 8.99, `the bed reaches ${low["River Bed"]![1]} m at a level of 0.1`);
  assert.ok(half["River Bed"]![1]! < 4.5 + RISE && half["River Bed"]![1]! > 4 && half["River Bank"]![0]! > 4.5 - RISE, `and ${half["River Bed"]![1]} m at 0.5`);
  const [flat, shaded] = await Promise.all([river.corners({ ...base, "Bed Level": 0 }), river.corners({ ...base, "Bed Level": 0, Smooth: true })]);
  assert.ok(shaded === 49 * 81 && flat > 2 * shaded, `${flat} corners with flat facets, ${shaded} shaded smooth`);
});
