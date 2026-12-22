// Levels of Detail, Check Levels and Collision Mesh (asset-tooling#1238, docs/geometry-nodes.md#mesh-operations) on a
// Bedded Rock. The levels pass the kit LOD policy as it stands, and a level cut in half, a level too many and a heavy
// game mesh are refused. The hull is measured here, not by the operation: closed, outward, close to the rock's face, and
// without its stones and soft foot. Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { Document, NodeIO } from "@gltf-transform/core";
import { runGeometryNodeGroup, type GeometryInput, type GeometryNodesRunResult, type GeometryNodeValue } from "../../../src/geometry-nodes.ts";

const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const TIMEOUT = 600_000;
const ROCK = { Seed: 5401, Width: 12.06, Depth: 7.792, Height: 4.462, "Lean X": 0.3, "Lean Y": -0.1, Taper: 0.2, Detail: 0.05 };
const LEVELS = ["Level 1", "Level 2", "Level 3"] as const;

const once = <T>(make: () => Promise<T>) => { let made: Promise<T> | undefined; return () => (made ??= make()); };
const work = once(() => mkdtemp(path.join(os.tmpdir(), "rock-levels-test-")));
let runs = 0;
async function run(group: string, values: Record<string, GeometryNodeValue>, geometry: Record<string, GeometryInput> = {}) {
  return runGeometryNodeGroup({ schemaVersion: 1, group, values, geometry }, {
    outputDirectory: path.join(await work(), `run-${(runs += 1)}`), baseDirectory: await work(), cacheDirectory: path.join(await work(), "cache"),
  });
}
const output = (result: GeometryNodesRunResult, socket = "Mesh"): GeometryInput => ({ glb: result.outputs[socket]!.glb.path, sidecar: result.outputs[socket]!.sidecar.path });

async function read(input: GeometryInput) {
  const root = (await new NodeIO().readBinary(new Uint8Array(await readFile(input.glb)))).getRoot();
  const points: number[][] = [], faces: number[][] = [], uvs: number[][] = [];
  for (const primitive of root.listMeshes().flatMap((mesh) => mesh.listPrimitives())) {
    const base = points.length, position = primitive.getAttribute("POSITION")!, uv = primitive.getAttribute("TEXCOORD_0"), index = primitive.getIndices()!.getArray()!;
    for (let i = 0; i < position.getCount(); i += 1) { points.push(position.getElement(i, [])); if (uv) uvs.push(uv.getElement(i, [])); }
    for (let i = 0; i < index.length; i += 3) faces.push([base + index[i]!, base + index[i + 1]!, base + index[i + 2]!]);
  }
  return { points, faces, uvs, images: root.listTextures().map((texture) => Buffer.from(texture.getImage()!).toString("base64")) };
}
const sculpt = once(() => run("Bedded Rock", ROCK));
const game = once(async () => run("Simplify Mesh", { Triangles: 2000, "Part Triangles": 16 }, { Mesh: output(await sculpt()) }));
const levels = once(async () => run("Levels of Detail", {}, { Mesh: output(await game()) }));
const inputs = async (): Promise<Record<string, GeometryInput>> => {
  const made = await levels();
  return { Mesh: output(await game()), ...Object.fromEntries(LEVELS.map((name) => [name, output(made, name)])) };
};

test("the levels of a baked rock share its maps and UVs, and pass the kit LOD policy", { skip, timeout: TIMEOUT }, async () => {
  const [detailed, mesh] = [output(await sculpt()), output(await game())];
  const baked = await run("Bake Maps", { "Texture Size": 256, Samples: 1, Occlusion: false }, { Detailed: detailed, Mesh: mesh });
  const made = await run("Levels of Detail", {}, { Mesh: output(baked) });
  const lod0 = await read(output(baked)), rest = await Promise.all(LEVELS.map((name) => read(output(made, name))));
  assert.ok(lod0.faces.length <= 2000 && lod0.images.length === 3);
  rest.forEach((level, index) => {
    const share = level.faces.length / lod0.faces.length;
    assert.ok(Math.abs(share - [0.48, 0.235, 0.115][index]!) < 0.02, `level ${index + 1} keeps ${share}`);
    assert.deepEqual(level.images, lod0.images, "the same three maps");
    assert.ok(level.uvs.length === level.points.length && level.uvs.every(([u, v]) => u! >= 0 && u! <= 1 && v! >= 0 && v! <= 1));
  });
  const checked = await run("Check Levels", {}, { Mesh: output(baked), ...Object.fromEntries(LEVELS.map((name) => [name, output(made, name)])) });
  const row = await read(output(checked, "Levels"));
  assert.equal(row.faces.length, lod0.faces.length + rest.reduce((sum, level) => sum + level.faces.length, 0), "all four side by side");
});

/** A 20 m block over everything with x > 0. */
async function block(): Promise<GeometryInput> {
  const document = new Document(), buffer = document.createBuffer();
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [i & 1 ? 20 : 0, i & 2 ? 10 : -10, i & 4 ? 10 : -10]);
  const faces = [0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5];
  const mesh = document.createMesh().addPrimitive(document.createPrimitive()
    .setAttribute("POSITION", document.createAccessor().setType("VEC3").setArray(new Float32Array(corners)).setBuffer(buffer))
    .setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint16Array(faces)).setBuffer(buffer)));
  document.createScene().addChild(document.createNode().setMesh(mesh));
  const glb = path.join(await work(), "block.glb");
  await writeFile(glb, await new NodeIO().writeBinary(document));
  return { glb };
}

test("Part Triangles keeps the far stones solid: without it the kit policy refuses the coarsest level", { skip, timeout: TIMEOUT }, async () => {
  // The kit's own grid of 3 cm, on which this rock's outline loses its stones.
  const fine = await run("Bedded Rock", { ...ROCK, Detail: 0.03 }), low = output(await run("Simplify Mesh", { Triangles: 2000, "Part Triangles": 16 }, { Mesh: output(fine) }));
  const check = async (each: number) => {
    const made = await run("Levels of Detail", { "Part Triangles": each }, { Mesh: low });
    return run("Check Levels", {}, { Mesh: low, ...Object.fromEntries(LEVELS.map((name) => [name, output(made, name)])) });
  };
  await check(4);
  await assert.rejects(check(0), /Check Levels: lod3: silhouette/);
});

test("a damaged level, a level that saves nothing and a heavy mesh are refused by name", { skip, timeout: TIMEOUT }, async () => {
  const good = await inputs();
  const half = await run("Boolean Cut", {}, { Mesh: good["Level 2"]!, Cutter: await block() });
  await Promise.all([
    run("Check Levels", {}, good),
    assert.rejects(run("Check Levels", {}, { ...good, "Level 2": output(half) }), /Check Levels: .*lod2.*(silhouette|IoU|iou)/),
    assert.rejects(run("Check Levels", {}, { ...good, "Level 1": good.Mesh! }), /Check Levels: .*lod1/),
    assert.rejects(run("Check Levels", { Triangles: 1000 }, good), /the mesh has \d+ triangles, more than 1000/),
  ]);
});

test("the collision hull is closed and outward, follows the face, and leaves out stones and foot", { skip, timeout: TIMEOUT }, async () => {
  const rock = output(await sculpt());
  const [hull, body] = await Promise.all([run("Collision Mesh", { "Lean X": 0.3, "Lean Y": -0.1 }, { Mesh: rock }).then((made) => read(output(made))), read(rock)]);
  const at = (p: number[]) => p.map((v) => v.toFixed(4)).join(), edges = new Map<string, number>();
  let volume = 0;
  for (const face of hull.faces) {
    const [a, b, c] = face.map((i) => hull.points[i]!) as [number[], number[], number[]];
    volume += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) + a[1]! * (b[2]! * c[0]! - b[0]! * c[2]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
    for (const [p, q] of [[a, b], [b, c], [c, a]] as const) edges.set(`${at(p)}|${at(q)}`, (edges.get(`${at(p)}|${at(q)}`) ?? 0) + 1);
  }
  for (const [edge, count] of edges) assert.ok(count === 1 && edges.get(edge.split("|").reverse().join("|")) === 1, `edge ${edge} has one face on each side`);
  assert.ok(volume > 0 && hull.faces.length <= 200, `${hull.faces.length} triangles, ${volume} m3`);
  // Outline by 15 degree sectors: the hull at mid height against the rock there, and at the ground against the rock with its foot and stones.
  const reach = (points: number[][], low: number, high: number) => {
    const sectors = Array.from({ length: 24 }, () => 0);
    for (const [x, y, z] of points as [number, number, number][]) if (y >= low && y <= high) { const s = Math.min(23, Math.floor(((Math.atan2(z, x) / Math.PI + 1) / 2) * 24)); sectors[s] = Math.max(sectors[s]!, Math.hypot(x, z)); }
    return sectors.filter((r) => r > 0).reduce((sum, r, _i, all) => sum + r / all.length, 0);
  };
  const samples = hull.faces.flatMap((face) => { const [a, b, c] = face.map((i) => hull.points[i]!) as [number[], number[], number[]]; return Array.from({ length: 66 }, (_, k) => { let [u, v] = [(k * 0.7549) % 1, (k * 0.5698) % 1]; if (u + v > 1) [u, v] = [1 - u, 1 - v]; return [0, 1, 2].map((q) => a[q]! * (1 - u - v) + b[q]! * u + c[q]! * v); }); });
  const middle = reach(samples, 1.8, 2.6) / reach(body.points, 1.8, 2.6), ground = reach(samples, -0.1, 0.3) / reach(body.points, -0.1, 0.3);
  assert.ok(middle > 0.85 && middle < 1.05, `at mid height the hull reaches ${middle} of the rock`);
  assert.ok(ground < 0.85, `at the ground it reaches ${ground} of the rock, its foot and stones`);
  const cut = await run("Boolean Cut", {}, { Mesh: rock, Cutter: await block() });
  await assert.rejects(run("Collision Mesh", {}, { Mesh: output(cut) }), /no surface on one side/);
});
