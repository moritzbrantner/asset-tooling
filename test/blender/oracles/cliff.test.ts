// The Cliff group (docs/geometry-nodes.md#cliff) against its oracle, the Infinigen cliff preset run by the pinned A.N.T.
// Landscape add-on, by docs/oracle-parity.md. Both run as producer steps over the same sizes and seeds and are measured
// on their height fields by relief-measure.ts, which also holds the tests every sheet group has. Runs with
// BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER; the oracle also needs `bun scripts/fetch-world-sources.ts`.
import test from "node:test";
import assert from "node:assert/strict";
import type { GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import type { KnownGap } from "../../oracle-parity.ts";
import { field, mean, measure, reliefOracle, type Field, type Measure } from "./relief-measure.ts";

/** What tells a cliff: its heights, slopes and roughness, the rise from front to back, the level ground and top, and where the face stands. */
const MEASURES: readonly Measure[] = ["heights", "slopes", "roughness", "rows", "level", "face"];
/** Numbers over their limit, each with the issue that closes it (docs/oracle-parity.md). */
const GAPS: KnownGap[] = [];
/**
 * The first run of this comparison, eight seeds against eight with the variety judged by the least and the most
 * among the halves, missed two variety limits at 30 m by a twentieth, and 16 against 32 judged that way two others. Over
 * 6,000 seeds the group and the oracle's formula have the same averages and the same spread between seeds, so the
 * judgement was put right and not the group (`against` in relief-measure.ts has the numbers). The group was
 * first looked at on seeds 1 to 4.
 */
const cliff = await reliefOracle("Cliff", "Infinigen Cliff", MEASURES);
const { skip, timeout, run, fields, measured, tool, sheet, node } = cliff;

cliff.compare("cliffs", GAPS);

cliff.controls("a flat plane, a dome, a smooth slope, a cliff turned round, other reliefs and wrong settings miss the limits", async (size, some, each, own) => [
  ["a flat plane", each(() => 0), MEASURES],
  ["a dome", each((x, y) => size.Height * Math.sqrt(Math.max(0, 1 - (2 * x - 1) ** 2 - (2 * y - 1) ** 2))), ["heights", "roughness", "rows", "level", "face"]],
  // The cliff's own wave and cuts without its cracks, a little further forward or back with each seed.
  ["a smooth slope", each((_, y, seed) => size.Height * Math.min(1, Math.max(0, (0.5 - 0.5 * Math.sin(Math.PI * (y - 1.38 - 0.02 * (seed % 8))) - 1 / 12) * 1.44))), ["slopes", "roughness"]],
  ["a cliff turned round", measured(own.map((made) => ({ ...made, rows: made.rows.toReversed() })), size), ["rows", "face"]],
  ["Terrain", measured(await fields("Terrain", size, sheet(size), some), size), ["heights", "rows", "level", "face"]],
  ["the mountain preset", await tool("Infinigen Mountain", size, some), ["heights", "rows", "level", "face"]],
  ["the mesa preset", await tool("Infinigen Mesa", size, some), ["heights", "slopes", "rows", "level"]],
  ["no distortion", measured(await node(size, { Distortion: 0 }, some), size), ["slopes", "roughness"]],
  ["one octave", measured(await node(size, { Octaves: 1 }, some), size), ["roughness"]],
  ["four times the features", measured(await node(size, { Features: 4 }, some), size), ["roughness"]],
]);

cliff.repeatable(0.3);

test("every setting does what it names", { skip, timeout }, async () => {
  const base = { Seed: 11, Width: 40, Depth: 24, Height: 9, Detail: 0.5 };
  const made = async (values: Record<string, GeometryNodeValue> = {}) => field((await run("Cliff", { ...base, ...values })).glb.path);
  const [plain, coarse, smooth, open, uncut, single, twice] = await Promise.all([
    made(), made({ Detail: 2 }), made({ Distortion: 0 }), made({ Foot: 0 }), made({ Plateau: 1 }), made({ Octaves: 1 }), made({ Width: 80, Features: 2 }),
  ]);
  for (const [name, { rows, up, width, depth }] of Object.entries({ plain, coarse, smooth, open, uncut, single })) {
    const heights = rows.flat();
    assert.ok(Math.abs(width - 40) < 1e-3 && Math.abs(depth - 24) < 1e-3, `${name}: ${width} by ${depth} m`);
    assert.ok(Math.abs(Math.min(...heights)) < 1e-3 && Math.abs(Math.max(...heights) - 9) < 1e-3, `${name} fits its height`);
    assert.ok(up, `${name} faces the sky`);
  }
  assert.deepEqual([plain.rows.length, plain.rows[0]!.length, coarse.rows.length, coarse.rows[0]!.length], [49, 81, 13, 21], "Detail sets the points");
  // The ground rises from the front to the back.
  assert.ok(mean(plain.rows[0]!) < 0.01 && mean(plain.rows.at(-1)!) > 8.99, `from ${mean(plain.rows[0]!)} m in front to ${mean(plain.rows.at(-1)!)} m behind`);
  const uneven = ({ rows }: Field) => Math.max(...rows.map((row) => Math.max(...row) - Math.min(...row)));
  assert.ok(uneven(smooth) < 1e-3 && uneven(plain) > 3, `without distortion every row is level: ${uneven(smooth)} m, with it ${uneven(plain)} m`);
  // The share of the sheet that lies exactly on the ground, and exactly at the top.
  const level = ({ rows }: Field) => [rows.flat().filter((h) => h < 1e-3).length, rows.flat().filter((h) => h > 9 - 1e-3).length].map((points) => points / rows.flat().length) as [number, number];
  assert.ok(level(plain)[0] > 0.2 && level(open)[0] < 0.01, `level ground: ${level(plain)[0]} of the sheet, ${level(open)[0]} without a foot`);
  assert.ok(level(plain)[1] > 0.2 && level(uncut)[1] < 0.01, `level top: ${level(plain)[1]} of the sheet, ${level(uncut)[1]} uncut`);
  const fine = (made: Field) => measure(made, 9).roughness[0]!;
  assert.ok(fine(single) < fine(plain) - 1, `one octave is smoother at the finest distance: ${fine(single)} against ${fine(plain)}`);
  // Twice the width with twice the features carries on the same cliff: its middle is the narrower one.
  const middle = twice.rows.map((row) => row.slice(40, 121));
  const apart = Math.max(...plain.rows.flatMap((row, y) => row.map((h, x) => Math.abs(h - middle[y]![x]!))));
  assert.ok(twice.rows[0]!.length === 161 && apart < 1e-3, `the middle of the wider cliff is ${apart} m off`);
  const [flat, shaded] = await Promise.all([cliff.corners(base), cliff.corners({ ...base, Smooth: true })]);
  assert.ok(shaded === 49 * 81 && flat > 2 * shaded, `${flat} corners with flat facets, ${shaded} shaded smooth`);
});
