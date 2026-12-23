// The Mesa group (docs/geometry-nodes.md#mesa) against its oracle, the Infinigen mesa preset run by the pinned A.N.T.
// Landscape add-on, by docs/oracle-parity.md. Both run as producer steps over the same sizes and seeds and are measured
// on their height fields by relief-measure.ts, which also holds the tests every sheet group has. Runs with
// BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER; the oracle also needs `bun scripts/fetch-world-sources.ts`.
import test from "node:test";
import assert from "node:assert/strict";
import type { GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import type { KnownGap } from "../../oracle-parity.ts";
import { field, measure, reliefOracle, type Field, type Measure } from "./relief-measure.ts";

/** What tells a mesa: its heights, slopes and roughness, its outline from front to back and from left to right, and the level ground and top. */
const MEASURES: readonly Measure[] = ["heights", "slopes", "roughness", "rows", "columns", "level"];
/** Numbers over their limit, each with the issue that closes it (docs/oracle-parity.md). */
const GAPS: KnownGap[] = [];
/** The group was first looked at on seeds 1 to 4. */
const mesa = await reliefOracle("Mesa", "Infinigen Mesa", MEASURES);
const { skip, timeout, run, fields, measured, tool, sheet, node } = mesa;

mesa.compare("cliffs", GAPS);

mesa.controls("a flat plane, a dome, a table without cracks, other reliefs and wrong settings miss the limits", async (size, some, each) => {
  // The mesa's own border and cut without its blocks and cracks, a little higher or lower with each seed.
  const border = (x: number, y: number) => { const d = Math.min(1, Math.sqrt(Math.abs(2 * x - 1) ** 3 + Math.abs(2 * y - 1) ** 3)); return 1 - d * d * (3 - 2 * d); };
  return [
    ["a flat plane", each(() => 0), MEASURES],
    ["a dome", each((x, y) => size.Height * Math.sqrt(Math.max(0, 1 - (2 * x - 1) ** 2 - (2 * y - 1) ** 2))), MEASURES],
    ["a table without cracks", each((x, y, seed) => size.Height * Math.min(1, (1.2 + 0.05 * (seed % 8)) * border(x, y))), MEASURES],
    ["Terrain", measured(await fields("Terrain", size, sheet(size), some), size), MEASURES],
    ["Terrain cut to a plateau", measured(await fields("Terrain", size, { ...sheet(size), Plateau: 0.4 }, some), size), MEASURES],
    ["Cliff", measured(await fields("Cliff", size, sheet(size), some), size), MEASURES],
    ["the mountain preset", await tool("Infinigen Mountain", size, some), MEASURES],
    ["the cliff preset", await tool("Infinigen Cliff", size, some), MEASURES],
    ["no terraces", measured(await node(size, { Terraces: 0 }, some), size), MEASURES],
    ["half the rise", measured(await node(size, { Rise: 1 }, some), size), ["heights", "roughness", "columns"]],
    ["half the ground", measured(await node(size, { Ground: 0.4 }, some), size), ["heights", "rows", "columns", "level"]],
    ["one octave", measured(await node(size, { Octaves: 1 }, some), size), MEASURES],
    ["three times the features", measured(await node(size, { Features: 8 }, some), size), ["slopes", "roughness"]],
  ];
});

mesa.repeatable(0.5);

test("every setting does what it names", { skip, timeout }, async () => {
  const base = { Seed: 11, Width: 40, Depth: 24, Height: 9, Detail: 0.5 };
  const made = async (values: Record<string, GeometryNodeValue> = {}) => field((await run("Mesa", { ...base, ...values })).glb.path);
  const [plain, coarse, open, low, high, deep, even, single, straight, bent] = await Promise.all([
    made(), made({ Detail: 2 }), made({ "Edge Falloff": 0 }), made({ Rise: 1 }), made({ Rise: 4 }), made({ Ground: 0.4 }), made({ Terraces: 0 }), made({ Octaves: 1 }), made({ Distortion: 0 }), made({ Distortion: 0.3 }),
  ]);
  for (const [name, { rows, up, width, depth }] of Object.entries({ plain, coarse, open, low, high, deep, even, single, straight, bent })) {
    const heights = rows.flat();
    assert.ok(Math.abs(width - 40) < 1e-3 && Math.abs(depth - 24) < 1e-3, `${name}: ${width} by ${depth} m`);
    assert.ok(Math.abs(Math.min(...heights)) < 1e-3 && Math.abs(Math.max(...heights) - 9) < 1e-3, `${name} fits its height`);
    assert.ok(up, `${name} faces the sky`);
  }
  assert.deepEqual([plain.rows.length, plain.rows[0]!.length, coarse.rows.length, coarse.rows[0]!.length], [49, 81, 13, 21], "Detail sets the points");
  const border = ({ rows }: Field) => [...rows[0]!, ...rows.at(-1)!, ...rows.flatMap((row) => [row[0]!, row.at(-1)!])];
  assert.ok(Math.max(...border(plain)) < 1e-3, "the border is level");
  assert.ok(Math.max(...border(open)) > 2, "open edges are not");
  // The flat top: the share of the sheet that lies exactly at the height.
  const top = ({ rows }: Field) => rows.flat().filter((h) => h > 9 - 1e-3).length / rows.flat().length;
  assert.ok(top(low) < top(plain) - 0.03 && top(plain) < top(high) - 0.03, `more rise, more flat top: ${top(low)}, ${top(plain)}, ${top(high)} of the sheet`);
  // Where a crack runs through the middle of the mesa, the rock stands at Ground, less the notch a terrace cuts there.
  const floor = ({ rows }: Field) => Math.min(...rows.slice(19, 30).flatMap((row) => row.slice(30, 51))) / 9;
  const notched = (ground: number) => ground - (Math.PI / 10 / 1.125) * Math.abs(Math.sin(Math.PI * 1.125 * ground));
  assert.ok(Math.abs(floor(even) - 0.8) < 0.06, `without terraces the cracks' floor is at ${floor(even)} of the height`);
  assert.ok(Math.abs(floor(plain) - notched(0.8)) < 0.06 && Math.abs(floor(deep) - notched(0.4)) < 0.06, `with them at ${floor(plain)}, and at ${floor(deep)} with half the ground`);
  const fine = (made: Field) => measure(made, 9).roughness[0]!;
  assert.ok(fine(single) < fine(plain) - 0.5, `one octave is smoother at the finest distance: ${fine(single)} against ${fine(plain)}`);
  // Distortion moves the cracks, further the more of it: the share of the sheet that changes sides of the flat top.
  const moved = (a: Field, b: Field) => a.rows.flat().filter((h, i) => (h > 9 - 1e-3) !== (b.rows.flat()[i]! > 9 - 1e-3)).length / a.rows.flat().length;
  assert.ok(moved(straight, bent) > 0.01 && moved(straight, plain) > 1.5 * moved(straight, bent), `the top changes on ${moved(straight, bent)} of the sheet at 0.3 and on ${moved(straight, plain)} at 1.15`);
  // Twice the width with twice the features carries on the same mesa: with open edges, its middle has the narrower one's flat top.
  const [narrow, wide] = await Promise.all([made({ "Edge Falloff": 0 }), made({ "Edge Falloff": 0, Width: 80, Features: 16 / 3 })]);
  const tops = (rows: number[][]) => rows.map((row) => row.map((h) => h > 9 - 1e-3));
  assert.ok(wide.rows[0]!.length === 161);
  assert.deepEqual(tops(wide.rows.map((row) => row.slice(40, 121))), tops(narrow.rows), "the middle of the wider mesa has the narrower one's flat top");
  const [flat, shaded] = await Promise.all([mesa.corners(base), mesa.corners({ ...base, Smooth: true })]);
  assert.ok(shaded === 49 * 81 && flat > 2 * shaded, `${flat} corners with flat facets, ${shaded} shaded smooth`);
});
