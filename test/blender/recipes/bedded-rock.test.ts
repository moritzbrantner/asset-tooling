// The Bedded Rock group (asset-tooling#1124, docs/geometry-nodes.md): the three limestone pieces' settings give their
// shipped footprints for any seed, the same seed the same bytes, and the two flaws of the recipe's sculpt are gone,
// measured on both. Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { runGeometryNodeGroup, type GeometryInput, type GeometryNodesRunResult, type GeometryNodeValue } from "../../../src/geometry-nodes.ts";

const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const TIMEOUT = 600_000;
/** Width, depth and height as shipped (test/blender/limestone-rocks), and the kit's own settings. */
const PIECES: Record<string, Record<string, number>> = {
  "outcrop-1": { Seed: 5401, Width: 12.06, Depth: 7.792, Height: 4.462, "Lean X": 0.3, "Lean Y": -0.1, Taper: 0.2 },
  "outcrop-2": { Seed: 5402, Width: 8.551, Depth: 5.91, Height: 3.214, "Lean X": -0.2, "Lean Y": 0.15, Taper: 0.24 },
  ledge: { Seed: 5403, Width: 11.973, Depth: 5.758, Height: 1.836, "Lean X": 0, "Lean Y": 0.1, Taper: 0.16 },
};
const DETAIL = 0.05;

let workPromise: Promise<string> | undefined;
const work = () => (workPromise ??= mkdtemp(path.join(os.tmpdir(), "bedded-rock-test-")));
let runs = 0;
async function run(group: string, values: Record<string, GeometryNodeValue>, geometry: Record<string, GeometryInput> = {}, replay = false) {
  return runGeometryNodeGroup({ schemaVersion: 1, group, values, geometry }, {
    outputDirectory: path.join(await work(), `run-${(runs += 1)}`), baseDirectory: await work(), cacheDirectory: path.join(await work(), "cache"), replay,
  });
}
const rock = (values: Record<string, GeometryNodeValue>, replay = false) => run("Bedded Rock", { Detail: DETAIL, ...values }, {}, replay);
const asInput = (result: GeometryNodesRunResult): GeometryInput => ({ glb: result.outputs.Mesh!.glb.path, sidecar: result.outputs.Mesh!.sidecar.path });

/** Points in glTF axes with their Mask, triangles, and the parts they form (welded by position). */
async function shape(glb: string) {
  const document = await new NodeIO().readBinary(new Uint8Array(await readFile(glb)));
  const points: number[][] = [], normals: number[][] = [], masks: number[][] = [], faces: number[] = [];
  for (const primitive of document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())) {
    const base = points.length, get = (name: string) => primitive.getAttribute(name);
    const mask = get("COLOR_0") ?? primitive.listSemantics().map((name) => get(name)!).find((a) => a.getType() === "VEC4" && a !== get("TANGENT"));
    for (let i = 0; i < get("POSITION")!.getCount(); i += 1) {
      points.push(get("POSITION")!.getElement(i, [])); normals.push(get("NORMAL")!.getElement(i, []));
      if (mask) masks.push(mask.getElement(i, []));
    }
    for (const i of primitive.getIndices()!.getArray()!) faces.push(base + i);
  }
  const ids = new Map<string, number>(), id = points.map((p) => { const key = p.map((v) => v.toFixed(4)).join(); return ids.get(key) ?? (ids.set(key, ids.size), ids.size - 1); });
  const parent = Array.from({ length: ids.size }, (_, i) => i);
  const find = (i: number) => { while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; } return i; };
  for (let t = 0; t < faces.length; t += 3) for (const k of [1, 2]) parent[find(id[faces[t + k]!]!)] = find(id[faces[t]!]!);
  const sizes = new Map<number, number>();
  for (let t = 0; t < faces.length; t += 3) { const root = find(id[faces[t]!]!); sizes.set(root, (sizes.get(root) ?? 0) + 1); }
  const largest = [...sizes].sort((a, b) => b[1] - a[1])[0]![0], body = points.map((_, i) => i).filter((i) => find(id[i]!) === largest);
  const min = [0, 1, 2].map((k) => points.reduce((m, p) => Math.min(m, p[k]!), Infinity)), max = [0, 1, 2].map((k) => points.reduce((m, p) => Math.max(m, p[k]!), -Infinity));
  return { points, normals, masks, faces, body, parts: sizes.size, min, max };
}
type Shape = Awaited<ReturnType<typeof shape>>;
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

/** The inner half of the flat top: how far its height jumps within 10 cm of plan at most, and how dark its cavities are. */
function flatTop({ points, masks, normals, body }: Shape) {
  const summit = body.reduce((m, i) => Math.max(m, points[i]![1]!), -Infinity);
  const upper = body.filter((i) => points[i]![1]! > summit * 0.6 && normals[i]![1]! > 0);
  const centre = [0, 2].map((k) => mean(upper.map((i) => points[i]![k]!)));
  const out = (i: number) => Math.hypot(points[i]![0]! - centre[0]!, points[i]![2]! - centre[1]!);
  const reach = mean(upper.map(out)), inner = upper.filter((i) => out(i) < reach * 0.6);
  const cells = new Map<string, number[]>();
  for (const i of inner) { const key = `${Math.floor(points[i]![0]! / 0.1)},${Math.floor(points[i]![2]! / 0.1)}`; cells.set(key, [...(cells.get(key) ?? []), points[i]![1]!]); }
  return { jump: Math.max(...[...cells.values()].map((ys) => Math.max(...ys) - Math.min(...ys))), cavity: mean(inner.map((i) => masks[i]![3]!)), darkest: inner.reduce((m, i) => Math.max(m, masks[i]![3]!), 0), points: inner.length };
}
/** The body's outline: its mean radius in 36 sectors at 8 heights. */
function outline({ points, body }: Shape, height: number) {
  const cells = Array.from({ length: 36 * 8 }, () => [] as number[]);
  for (const i of body) {
    const [x, y, z] = points[i]! as [number, number, number], level = Math.floor((y / height) * 8);
    if (level >= 0 && level < 8) cells[level * 36 + Math.min(35, Math.floor(((Math.atan2(z, x) / Math.PI + 1) / 2) * 36))]!.push(Math.hypot(x, z));
  }
  return cells.map((cell) => (cell.length ? mean(cell) : 0));
}

test("every limestone piece has its shipped footprint and height, for its own seed and another", { skip, timeout: TIMEOUT }, async () => {
  await Promise.all(Object.entries(PIECES).map(async ([name, settings]) => {
    const [own, other] = await Promise.all([rock(settings), rock({ ...settings, Seed: settings.Seed! + 1000 })]);
    const [a, b] = await Promise.all([shape(own.outputs.Mesh!.glb.path), shape(other.outputs.Mesh!.glb.path)]);
    for (const made of [a, b]) {
      const size = [made.max[0]! - made.min[0]!, made.max[2]! - made.min[2]!, made.max[1]!];
      ["Width", "Depth", "Height"].forEach((key, k) => assert.ok(Math.abs(size[k]! - settings[key]!) < settings[key]! * 0.001, `${name}: ${key} is ${size[k]}`));
      assert.ok(made.min[1]! < -0.3, `${name} reaches below the ground: ${made.min[1]}`);
      assert.equal(made.parts, 21, `${name}: the rock and its 20 stones`);
    }
    // Another seed is another rock, not the same one renamed: its outline moves by more than a tenth of a metre.
    const [here, there] = [outline(a, settings.Height!), outline(b, settings.Height!)];
    const moved = mean(here.map((r, i) => Math.abs(r - there[i]!)));
    assert.ok(moved > 0.1, `${name}: the outline moved ${moved} m`);
  }));
});

test("the same seed gives the same bytes, and settings change what they name", { skip, timeout: TIMEOUT }, async () => {
  const settings = PIECES["outcrop-2"]!;
  const [first, again, bare, level] = await Promise.all([rock(settings), rock(settings, true), rock({ ...settings, Stones: 0 }), rock({ ...settings, "Top Slope": 0 })]);
  assert.equal(again.outputs.Mesh!.glb.sha256, first.outputs.Mesh!.glb.sha256);
  assert.equal(again.outputs.Mesh!.sidecar.sha256, first.outputs.Mesh!.sidecar.sha256);
  assert.equal((await shape(bare.outputs.Mesh!.glb.path)).parts, 1, "no stones");
  assert.notEqual(level.outputs.Mesh!.glb.sha256, first.outputs.Mesh!.glb.sha256);
});

test("the flat top neither pinches nor darkens at its centre, as the recipe's sculpt does, and the faces keep its cavities", { skip, timeout: TIMEOUT }, async () => {
  const prefix = path.join(await work(), "recipe");
  const [made] = await Promise.all([rock(PIECES["outcrop-1"]!), promisify(execFile)(process.env.ASSET_TOOLING_BLENDER!, ["--background", "--factory-startup",
    "--python-exit-code", "1", "--python", path.resolve(import.meta.dirname, "../limestone-rocks/rock-sculpt.py"), "--",
    path.resolve(import.meta.dirname, "../../../adapters/blender/limestone_rocks.py"), "outcrop-1", prefix], { maxBuffer: 1 << 26 })]);
  const [mine, recipe] = await Promise.all([shape(made.outputs.Mesh!.glb.path), shape(`${prefix}.glb`)]), now = flatTop(mine), before = flatTop(recipe);
  assert.ok(now.jump < 0.15 && before.jump > 0.3, `the top jumps ${now.jump} m, the recipe's ${before.jump} m`);
  assert.ok(now.darkest < 0.05 && before.darkest > 0.2, `the top's darkest cavity is ${now.darkest}, the recipe's ${before.darkest}`);
  const faces = ({ points, masks, body }: Shape) => mean(body.filter((i) => points[i]![1]! > 1.8 && points[i]![1]! < 3).map((i) => masks[i]![3]!));
  const ratio = faces(mine) / faces(recipe);
  assert.ok(ratio > 0.7 && ratio < 1.6, `the faces' cavities are ${ratio} of the recipe's`);
});

test("its Mask paints a grassy foot and bare faces, and the rock keeps its footprint through the kit's budget", { skip, timeout: TIMEOUT }, async () => {
  const settings = PIECES["outcrop-1"]!, made = await rock(settings), { points, masks, body } = await shape(made.outputs.Mesh!.glb.path);
  const at = (low: number, high: number, channel: number) => mean(body.filter((i) => points[i]![1]! > low && points[i]![1]! < high).map((i) => masks[i]![channel]!));
  assert.ok(at(0, 0.4, 1) > 0.6 && at(1.8, 3, 1) < 0.25, "grass grows at the foot, not on the faces");
  const low = await shape((await run("Simplify Mesh", { Triangles: 2000, "Part Triangles": 16 }, { Mesh: asInput(made) })).outputs.Mesh!.glb.path);
  assert.ok(low.faces.length / 3 <= 2000 && low.parts === 21, `${low.faces.length / 3} triangles in ${low.parts} parts`);
  for (const [axis, key] of [[0, "Width"], [2, "Depth"]] as const) {
    const size = low.max[axis]! - low.min[axis]!;
    assert.ok(Math.abs(size - settings[key]!) < settings[key]! * 0.02, `${key} is ${size} m after the cut`);
  }
});
