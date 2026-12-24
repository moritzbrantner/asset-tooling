// The Volcano group (docs/geometry-nodes.md#volcano) against its oracle, the Infinigen volcano preset run by the pinned
// A.N.T. Landscape add-on, by docs/oracle-parity.md. Both run as producer steps over the same sizes and seeds and are
// measured on their height fields by relief-measure.ts, which also holds the tests every sheet group has. Runs with
// BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER; the oracle also needs `bun scripts/fetch-world-sources.ts`.
// One difference to the oracle is decided (the owner, 2026-12-24): the source's cracks lie in the same place for every
// seed, and the group's in another for each. The comparison runs on the group as it is, and the last test checks
// that seeds differ in their lava lines and in nothing else that the seed does not already bend.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import type { GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import type { KnownGap } from "../../oracle-parity.ts";
import { field, mean, measure, reliefOracle, type Field, type Measure } from "./relief-measure.ts";

/**
 * What tells a volcano: its heights and slopes, how much of it is level (the ground around its foot), its roughness,
 * its outline from left to right and from front to back, and its rings around the middle: a crater, a rim and flanks
 * that fall to the foot.
 */
const MEASURES: readonly Measure[] = ["heights", "slopes", "flats", "roughness", "columns", "rows", "rings"];
/** Numbers over their limit, each with the issue that closes it (docs/oracle-parity.md). */
const GAPS: KnownGap[] = [];
/** The group was first looked at on seeds 1 to 4, and set on seeds 1000 to 1099. */
const volcano = await reliefOracle("Volcano", "Infinigen Volcano", MEASURES);
const { skip, timeout, run, fields, measured, tool, sheet, node } = volcano;

/** The cone without its bends and cracks, on a square sheet from 0 to 1: the marble's rings as a triangle wave, and the round foot. */
const tri = (turns: number) => Math.abs(2 * (turns - Math.floor(turns)) - 1);
const cone = (across: number, along: number, crater = 1) => { const t = (Math.PI ** 2 * (across ** 2 + along ** 2)) / crater ** 2; return tri((2 * Math.cos(t)) / (1 + 2 * t) / (2 * Math.PI)); };
const smooth = (d: number) => { const t = Math.min(1, d); return t * t * (3 - 2 * t); };

volcano.compare("landforms", GAPS);

volcano.controls("a flat plane, a dome, a smooth cone with a crater, a volcano turned over, other reliefs and wrong settings miss the limits", async (size, some, each, own) => [
  ["a flat plane", each(() => 0), MEASURES],
  ["a dome", each((x, y) => size.Height * Math.sqrt(Math.max(0, 1 - (2 * x - 1) ** 2 - (2 * y - 1) ** 2))), ["heights", "slopes", "flats", "columns", "rows", "rings"]],
  // The volcano's own cone and foot without its bends and cracks, a little wider with each seed.
  ["a smooth cone with a crater", each((x, y, seed) => size.Height * cone(2 * x - 1, 2 * y - 1, 1 + 0.01 * (seed % 8)) * (1 - smooth(Math.hypot(2 * x - 1, 2 * y - 1)))), ["slopes", "flats", "roughness"]],
  ["a volcano turned upside down", measured(own.map((made) => ({ ...made, rows: made.rows.map((row) => row.map((h) => size.Height - h)) })), size), ["heights", "columns", "rows", "rings"]],
  ["Terrain", measured(await fields("Terrain", size, sheet(size), some), size), ["heights", "slopes", "flats", "columns", "rows", "rings"]],
  ["the mesa preset", await tool("Infinigen Mesa", size, some), MEASURES],
  ["no distortion", measured(await node(size, { Distortion: 0 }, some), size), ["heights", "slopes", "flats", "columns", "rows", "rings"]],
  ["no cracks", measured(await node(size, { Cracks: 0 }, some), size), ["flats", "roughness", "rows", "rings"]],
  ["cracks twice as deep", measured(await node(size, { Cracks: 1 }, some), size), ["slopes", "roughness"]],
  ["smooth cracks", measured(await node(size, { "Crack Distortion": 0 }, some), size), ["flats"]],
  ["no foot", measured(await node(size, { "Edge Falloff": 0 }, some), size), MEASURES],
  // It missed the slopes too while every seed had the same cracks (0.069 against 0.052). With cracks of its own on
  // every seed the eight seeds' slopes are 0.051 apart, just inside, and the other four stay at about twice their limits.
  ["one octave", measured(await node(size, { Octaves: 1 }, some), size), ["heights", "flats", "columns", "rows"]],
  // A crater half as wide is no far-off shape: the cone and its bends are the same, half as large. Its averages stay
  // at or inside their limits (asset-tooling#1377). On the group's own seeds, by the limits the group itself keeps, its
  // seeds are too alike from front to back and from left to right, where bends half as large even out: 1.28 and 1.42
  // times the limit when this was set.
  ["a crater half as wide", measured(await node(size, { Crater: 0.5 }, size.own), size), [], ["rows", "columns"]],
]);

volcano.repeatable(0.1, [["Volcano Rock", [0.295, 0.275, 0.235, 1]], ["Volcano Lava", [0.62, 0.16, 0.04, 1]]]);

test("every setting does what it names", { skip, timeout }, async () => {
  const base = { Seed: 11, Width: 40, Depth: 24, Height: 9, Detail: 0.5 };
  // The cone alone: no turbulence, crust, cracks or foot.
  const bare = { Distortion: 0, Crust: 0, Cracks: 0, "Edge Falloff": 0 };
  const made = async (values: Record<string, GeometryNodeValue> = {}) => field((await run("Volcano", { ...base, ...values })).glb.path);
  const [plain, coarse, rings, wide, footed, crusted, cracked, deep, ragged, bent, mild, calm] = await Promise.all([
    made(), made({ Detail: 2 }), made(bare), made({ ...bare, Crater: 2 }), made({ ...bare, "Edge Falloff": 2 }), made({ ...bare, "Edge Falloff": 2, Crust: 0.5 }), made({ ...bare, Cracks: 0.5, "Crack Distortion": 0 }),
    made({ ...bare, Cracks: 1, "Crack Distortion": 0 }), made({ ...bare, Cracks: 0.5, "Crack Distortion": 2 }), made({ ...bare, Distortion: 1.5 }), made({ ...bare, Distortion: 0.4 }), made({ ...bare, Distortion: 1.5, Octaves: 1 }),
  ]);
  for (const [name, { rows, up, width, depth }] of Object.entries({ plain, coarse, rings, wide, footed, crusted, cracked, deep, ragged, bent, mild, calm })) {
    const heights = rows.flat();
    assert.ok(Math.abs(width - 40) < 1e-3 && Math.abs(depth - 24) < 1e-3, `${name}: ${width} by ${depth} m`);
    assert.ok(Math.abs(Math.min(...heights)) < 1e-3 && Math.abs(Math.max(...heights) - 9) < 1e-3, `${name} fits its height`);
    assert.ok(up, `${name} faces the sky`);
  }
  assert.deepEqual([plain.rows.length, plain.rows[0]!.length, coarse.rows.length, coarse.rows[0]!.length], [49, 81, 13, 21], "Detail sets the points");

  /** A formula's sheet fitted to the height as the group fits its own: `relief(x, y)` in metres from the middle. */
  const fitted = (relief: (x: number, y: number) => number) => {
    const raw = plain.rows.map((row, j) => row.map((_, i) => relief(i * 0.5 - 20, j * 0.5 - 12))), low = Math.min(...raw.flat()), high = Math.max(...raw.flat());
    return raw.map((row) => row.map((r) => ((r - low) / (high - low)) * 9));
  };
  const off = ({ rows }: Field, formula: number[][]) => Math.max(...rows.flatMap((row, j) => row.map((h, i) => Math.abs(h - formula[j]![i]!))));
  // The cone is the source's ring, laid out in half the shorter side (12 m): a crater in the middle, a rim around it.
  assert.ok(off(rings, fitted((x, y) => cone(x / 12, y / 12))) < 2e-3, `the cone is ${off(rings, fitted((x, y) => cone(x / 12, y / 12)))} m off the rings`);
  assert.ok(off(wide, fitted((x, y) => cone(x / 12, y / 12, 2))) < 2e-3, `a crater twice as wide is ${off(wide, fitted((x, y) => cone(x / 12, y / 12, 2)))} m off`);
  const middle = (made: Field) => made.rows[24]![40]!;
  assert.ok(middle(rings) < 9 * 0.4 && Math.max(...rings.rows[24]!) > 8.5, `the crater's floor lies at ${middle(rings)} m, its rim at the height`);
  // The foot brings the border to level ground, round within the footprint, and Crust lifts the cone on it.
  const foot = (x: number, y: number) => 1 - smooth(Math.sqrt((Math.abs(x) / 20) ** 2 + (Math.abs(y) / 12) ** 2));
  assert.ok(off(footed, fitted((x, y) => cone(x / 12, y / 12) * foot(x, y))) < 2e-3, `the footed cone is ${off(footed, fitted((x, y) => cone(x / 12, y / 12) * foot(x, y)))} m off`);
  assert.ok(off(crusted, fitted((x, y) => (cone(x / 12, y / 12) + 0.5) * foot(x, y))) < 2e-3, `a crust of 0.5 is ${off(crusted, fitted((x, y) => (cone(x / 12, y / 12) + 0.5) * foot(x, y)))} m off`);
  const border = ({ rows }: Field) => [...rows[0]!, ...rows.at(-1)!, ...rows.flatMap((row) => [row[0]!, row.at(-1)!])];
  assert.ok(Math.max(...border(footed)) < 1e-3 && Math.max(...border(rings)) > 5, "the border is level with a foot, and not without");
  // Cracks cut lines into a crust, deeper the more of them, and ragged with their distortion.
  const rough = (made: Field) => measure(made, 9).roughness[0]!;
  assert.ok(rough(cracked) > rough(rings) + 1 && rough(deep) > rough(cracked) + 0.3 && rough(ragged) > rough(cracked) + 0.3, `roughness at the finest distance: ${rough(rings)} without cracks, ${rough(cracked)} with, ${rough(deep)} twice as deep, ${rough(ragged)} ragged`);
  // Distortion bends the cone, further the more of it; fewer octaves leave it smoother.
  const moved = (a: Field) => mean(a.rows.flatMap((row, j) => row.map((h, i) => Math.abs(h - rings.rows[j]![i]!))));
  assert.ok(moved(mild) > 0.1 && moved(bent) > 1.5 * moved(mild), `the ground moves ${moved(mild)} m at a distortion of 0.4 and ${moved(bent)} m at 1.5`);
  assert.ok(rough(calm) < rough(bent) - 0.3, `one octave is smoother at the finest distance: ${rough(calm)} against ${rough(bent)}`);
  // Lava lies in the cracks: more of it the higher its level, none at 0, and none without cracks.
  const parts = async (values: Record<string, GeometryNodeValue>) => {
    const document = await new NodeIO().readBinary(new Uint8Array(await readFile((await run("Volcano", { ...base, ...values })).glb.path)));
    return Object.fromEntries(document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives()).map((primitive) => [primitive.getMaterial()!.getName(), primitive.getIndices()!.getCount() / 3]));
  };
  const [some, more, none, whole] = await Promise.all([parts({}), parts({ Lava: 0.7 }), parts({ Lava: 0 }), parts({ Cracks: 0 })]);
  assert.deepEqual([Object.keys(some).sort(), Object.keys(none), Object.keys(whole)], [["Volcano Lava", "Volcano Rock"], ["Volcano Rock"], ["Volcano Rock"]], "lava at 0 and no cracks leave rock alone");
  assert.ok(some["Volcano Lava"]! > 200 && more["Volcano Lava"]! > 1.3 * some["Volcano Lava"]! && some["Volcano Lava"]! < some["Volcano Rock"]! / 4, `${some["Volcano Lava"]} triangles of lava at 0.1, ${more["Volcano Lava"]} at 0.7, ${some["Volcano Rock"]} of rock`);
  const [flat, shaded] = await Promise.all([volcano.corners({ ...base, Lava: 0 }), volcano.corners({ ...base, Lava: 0, Smooth: true })]);
  assert.ok(shaded === 49 * 81 && flat > 2 * shaded, `${flat} corners with flat facets, ${shaded} shaded smooth`);
});

// The decided difference (the owner, 2026-12-24). Without turbulence the cone is the same on every seed, so what the
// seeds differ in is their cracks: without cracks they are the same sheet. With them the lava lies along other lines
// on each (7 to 12 % of its triangles in common when this was set, 600 to 874 of them) and the ground is 0.14 to
// 0.15 m apart on average. Before, the lava's triangles were the same on every seed.
volcano.ownLayout("lava lines", {
  part: "Volcano Lava", still: { Width: 40, Depth: 24, Height: 9, Detail: 0.5, Distortion: 0 }, without: { Cracks: 0 }, least: 0.05, alike: 0.5, shared: 0.3,
});
