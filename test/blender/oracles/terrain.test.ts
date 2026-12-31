// The Terrain group (asset-tooling#1245) against its oracle, the pinned A.N.T. Landscape add-on's mountain, by
// docs/oracle-parity.md. Both run as producer steps over the same sizes and seeds and are measured on their height
// fields by relief-measure.ts, which also holds the tests every sheet group has. Runs with BLENDER_TESTS=1 and
// ASSET_TOOLING_BLENDER; the oracle also needs `bun scripts/fetch-world-sources.ts`.
import test from "node:test";
import assert from "node:assert/strict";
import type { GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import type { KnownGap } from "../../oracle-parity.ts";
import { field, reliefOracle, type Field, type Measure } from "./relief-measure.ts";

/** What tells a mountain: its heights, slopes and roughness. */
const MEASURES: readonly Measure[] = ["heights", "slopes", "roughness"];
/** Numbers over their limit, each with the issue that closes it (docs/oracle-parity.md). */
const GAPS: KnownGap[] = [];
const terrain = await reliefOracle("Terrain", "Infinigen Mountain", MEASURES);
const { skip, timeout, run, measured, tool, node } = terrain;

terrain.compare("terrain", GAPS);

const wave = (at: number) => Math.sin(at * Math.PI * 4);
terrain.controls("a flat plane, a sine surface, another preset and wrong settings miss the limits", async (size, some, each) => [
  ["a flat plane", each(() => 0), MEASURES],
  ["a sine surface", each((x, y, seed) => size.Height * (0.5 + 0.5 * wave(x + seed / 9) * wave(y + seed / 7))), MEASURES],
  ["the mesa preset", await tool("Infinigen Mesa", size, some), MEASURES],
  ["the volcano preset", await tool("Infinigen Volcano", size, some), MEASURES],
  ["three octaves", measured(await node(size, { Octaves: 3 }, some), size), ["roughness"]],
  ["twice the features", measured(await node(size, { Features: 4 }, some), size), ["slopes", "roughness"]],
]);

terrain.repeatable(0.4);

test("every setting does what it names", { skip, timeout }, async () => {
  const base = { Seed: 11, Width: 40, Depth: 24, Height: 9, Detail: 0.5 };
  const made = async (values: Record<string, GeometryNodeValue> = {}) => field((await run("Terrain", { ...base, ...values })).glb.path);
  const [plain, coarse, open, plateau] = await Promise.all([made(), made({ Detail: 2 }), made({ "Edge Falloff": 0 }), made({ Plateau: 0.4 })]);
  const border = ({ rows }: Field) => [...rows[0]!, ...rows.at(-1)!, ...rows.flatMap((row) => [row[0]!, row.at(-1)!])];
  for (const [name, { rows, up, width, depth }] of Object.entries({ plain, coarse, open, plateau })) {
    const heights = rows.flat();
    assert.ok(Math.abs(width - 40) < 1e-3 && Math.abs(depth - 24) < 1e-3, `${name}: ${width} by ${depth} m`);
    assert.ok(Math.abs(Math.min(...heights)) < 1e-3 && Math.abs(Math.max(...heights) - 9) < 1e-3, `${name} fits its height`);
    assert.ok(up, `${name} faces the sky`);
  }
  assert.deepEqual([plain.rows.length, plain.rows[0]!.length, coarse.rows.length, coarse.rows[0]!.length], [49, 81, 13, 21], "Detail sets the points");
  assert.ok(Math.max(...border(plain)) < 1e-3, "the border is level");
  assert.ok(Math.max(...border(open)) > 2, "open edges are not");
  const top = ({ rows }: Field) => rows.flat().filter((h) => h > 9 - 1e-3).length / rows.flat().length;
  assert.ok(top(plain) < 0.01 && top(plateau) > 0.1, `the plateau covers ${top(plateau)} of the ground`);
});
