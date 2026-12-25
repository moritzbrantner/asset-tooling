// The library's shader-node materials on a real Blender (asset-tooling#1309, docs/geometry-nodes.md#materials): a
// material group's output bound to Set Material's socket, carried through Simplify Mesh and baked by Bake Maps. What the
// maps hold is measured here from their decoded pixels, never read from the producer's observations.
// Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { cp, mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { NodeIO, type Texture } from "@gltf-transform/core";
import { validateBytes } from "gltf-validator";
import {
  listGeometryOperations, parseGeometryNodesRequest, runGeometryNodeGroup,
  type GeometryInput, type GeometryNodeValue, type GeometryNodesRunResult,
} from "../../../src/geometry-nodes.ts";
import { decodePng } from "../../../src/lod-bake.js";

const EXAMPLE = fileURLToPath(new URL("../../../examples/material-bake", import.meta.url));
const MATERIALS = ["Stone Material", "Wood Material", "Plaster Material"];
const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const TIMEOUT = 600_000;

let workPromise: Promise<string> | undefined;
const work = () => (workPromise ??= mkdtemp(path.join(os.tmpdir(), "shader-materials-test-")));
let runs = 0;
async function run(group: string, geometry: Record<string, GeometryInput>, values: Record<string, GeometryNodeValue> = {}, replay = false) {
  return runGeometryNodeGroup({ schemaVersion: 1, group, values, geometry }, {
    outputDirectory: path.join(await work(), `run-${(runs += 1)}`), baseDirectory: await work(), cacheDirectory: path.join(await work(), "cache"),
    ...(replay ? { replay } : {}),
  });
}
const asInput = (result: GeometryNodesRunResult, socket = "Mesh"): GeometryInput =>
  ({ glb: result.outputs[socket]!.glb.path, sidecar: result.outputs[socket]!.sidecar.path });

let rockPromise: Promise<GeometryNodesRunResult> | undefined;
const rock = () => (rockPromise ??= run("Boulder", {}, { Seed: 22, Width: 2.6, Depth: 1.95, Height: 1.75, Detail: 0.12 }));
const BAKE = { "Texture Size": 256, Samples: 1, Occlusion: false };
/** A material on the rock, baked onto the rock itself, so that every relief in the maps is the material's. */
async function bake(group: string, values: Record<string, GeometryNodeValue>, replay = false) {
  const material = await run(group, {}, values);
  const dressed = asInput(await run("Set Material", { Mesh: asInput(await rock()), Material: asInput(material, "Material") }));
  return { dressed, baked: await run("Bake Maps", { Detailed: dressed, Mesh: dressed }, BAKE, replay) };
}

const document = async (file: string) => new NodeIO().readBinary(new Uint8Array(await readFile(file)));
const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
/** The mean and the spread of a map's channel, linear for a colour. */
async function channel(texture: Texture | null, index: number, colour = false) {
  assert.ok(texture, "the slot has a map");
  const { pixels, width, height } = await decodePng(texture.getImage()!);
  const values = Array.from({ length: width * height }, (_, i) => pixels[i * 4 + index]! / 255).map((v) => (colour ? toLinear(v) : v));
  const middle = mean(values);
  return { mean: middle, spread: Math.sqrt(mean(values.map((v) => (v - middle) ** 2))) };
}
async function measured(result: GeometryNodesRunResult) {
  const materials = (await document(result.outputs.Mesh!.glb.path)).getRoot().listMaterials();
  assert.equal(materials.length, 1);
  const [material] = materials;
  const [red, green, blue] = await Promise.all([0, 1, 2].map((index) => channel(material!.getBaseColorTexture(), index, true)));
  const orm = material!.getMetallicRoughnessTexture();
  return { red: red!, green: green!, blue: blue!, roughness: await channel(orm, 1), metallic: await channel(orm, 2) };
}
/** The mean angle between two baked results' normal maps, in degrees. Both lie on the same unwrap. */
async function turned(a: GeometryNodesRunResult, b: GeometryNodesRunResult) {
  const [p, q] = await Promise.all([a, b].map(async (result) =>
    (await decodePng((await document(result.outputs.Mesh!.glb.path)).getRoot().listMaterials()[0]!.getNormalTexture()!.getImage()!)).pixels));
  const angles: number[] = [];
  for (let i = 0; i < p!.length; i += 4) {
    const [m, n] = [p!, q!].map((pixels) => [0, 1, 2].map((k) => pixels[i + k]! / 127.5 - 1));
    const cosine = m!.reduce((sum, v, k) => sum + v * n![k]!, 0) / (Math.hypot(...m!) * Math.hypot(...n!));
    angles.push(Math.acos(Math.min(1, cosine)) * 180 / Math.PI);
  }
  return mean(angles);
}

test("the listing offers the material groups and Set Material's material socket", { skip, timeout: TIMEOUT }, async () => {
  const { groups } = await listGeometryOperations({ cacheDirectory: path.join(await work(), "cache") });
  const shape = (name: string) => groups.find((group) => group.name === name)!;
  assert.deepEqual(groups.filter((group) => group.family === "materials").map((group) => group.name), MATERIALS);
  for (const name of MATERIALS) {
    const { supported, diagnostics, role, inputs, outputs, description } = shape(name);
    assert.deepEqual([supported, diagnostics, role], [true, [], "group"], name);
    assert.deepEqual(outputs.map((socket) => [socket.name, socket.type, socket.geometryKind, socket.supported]), [["Material", "MATERIAL", "material", true]]);
    assert.ok(description.length > 40 && inputs.every((socket) => socket.description.length > 5 && socket.supported && socket.geometryKind === null), name);
    assert.deepEqual(["Color", "Roughness", "Size", "Relief", "Seed"].filter((setting) => !inputs.some((socket) => socket.name === setting)), []);
  }
  assert.deepEqual(shape("Set Material").inputs.map((socket) => [socket.name, socket.type, socket.geometryKind]), [["Mesh", "GEOMETRY", "mesh"], ["Material", "MATERIAL", "material"]]);
  assert.equal(shape("Set Material").supported, true);
});

test("the example graph runs from its saved requests to baked maps", { skip, timeout: TIMEOUT }, async () => {
  const directory = path.join(await work(), "example"), out = path.join(directory, "out");
  for (const file of (await readdir(EXAMPLE)).filter((name) => name.endsWith(".json"))) await cp(path.join(EXAMPLE, file), path.join(directory, file));
  const results: Record<string, GeometryNodesRunResult> = {};
  for (const name of ["boulder", "stone", "dressed", "reduced", "baked"]) {
    const request = parseGeometryNodesRequest(JSON.parse(await readFile(path.join(directory, `${name}.json`), "utf8")));
    results[name] = await runGeometryNodeGroup(request, { outputDirectory: path.join(out, name), baseDirectory: directory, cacheDirectory: path.join(await work(), "cache") });
  }
  assert.ok(results.reduced!.outputs.Mesh!.summary.mesh!.triangles <= 1236);
  // The material travels as a plain colour with its record, through Simplify Mesh too, and is gone once it is baked.
  const extras = async (name: string, socket = "Mesh") => (await document(results[name]!.outputs[socket]!.glb.path)).getRoot().listMaterials().map((material) => material.getExtras());
  const [made] = await extras("stone", "Material");
  assert.equal((made as { assetTooling: { shaderGroup: { group: string } } }).assetTooling.shaderGroup.group, "Stone Material");
  assert.deepEqual([await extras("dressed"), await extras("reduced"), await extras("baked")], [[made], [made], [{ normalMapSpace: "object" }]]);
  for (const [name, socket] of [["stone", "Material"], ["dressed", "Mesh"], ["baked", "Mesh"]] as const) {
    const report = await validateBytes(new Uint8Array(await readFile(results[name]!.outputs[socket]!.glb.path)), { format: "glb", writeTimestamp: false, maxIssues: 100, externalResourceFunction: () => Promise.reject(new Error("no external resources")) });
    assert.equal(report.issues.numErrors, 0, `${name} is valid glTF: ${JSON.stringify(report.issues.messages)}`);
  }
  const { red, green, blue, roughness } = await measured(results.baked!);
  assert.ok(red.mean > green.mean && green.mean > blue.mean && red.spread > 0.02 && roughness.spread > 0.005, "a patterned warm grey");
});

test("every material bakes to its colour, its roughness and its relief", { skip, timeout: TIMEOUT }, async () => {
  for (const group of MATERIALS) {
    const Color = [0.4, 0.2, 0.1, 1];
    const { baked } = await bake(group, { Color, Roughness: 0.6, Seed: 3 }), map = await measured(baked);
    // The pattern shades the authored colour without tinting it, and stays near it.
    for (const [value, authored] of [[map.red.mean, 0.4], [map.green.mean, 0.2], [map.blue.mean, 0.1]] as const) {
      assert.ok(Math.abs(value / authored - 1) < 0.3, `${group}: mean ${value} for ${authored}`);
    }
    assert.ok(Math.abs(map.red.mean / map.green.mean - 2) < 0.15 && Math.abs(map.green.mean / map.blue.mean - 2) < 0.15, `${group} keeps the hue`);
    assert.ok(map.red.spread > 0.01, `${group} has a pattern: ${map.red.spread}`);
    assert.ok(Math.abs(map.roughness.mean - 0.6) < 0.08 && map.roughness.spread > 0.003 && map.metallic.mean === 0, `${group}: roughness ${map.roughness.mean}`);

    // One setting changed: the colour map follows Color, the roughness map Roughness and the normal map Relief.
    const other = await measured((await bake(group, { Color: [0.1, 0.2, 0.4, 1], Roughness: 0.3, Seed: 3 })).baked);
    assert.ok(Math.abs(other.blue.mean - map.red.mean) < 0.01 && Math.abs(other.red.mean - map.blue.mean) < 0.01, `${group} follows Color`);
    assert.ok(Math.abs(map.roughness.mean - other.roughness.mean - 0.3) < 0.03, `${group} follows Roughness`);
    const smooth = (await bake(group, { Color, Roughness: 0.6, Seed: 3, Relief: 0 })).baked;
    assert.ok(await turned(baked, smooth) > 1, `${group}: the relief is in the normal map: ${await turned(baked, smooth)}°`);
  }
});

test("a bake that ignores the nodes fails the measure", { skip, timeout: TIMEOUT }, async () => {
  const { dressed, baked } = await bake("Stone Material", { Color: [0.4, 0.2, 0.1, 1], Roughness: 0.6, Seed: 3 });
  // The same mesh without the material's record: Bake Maps then has the plain colour alone.
  const plain = await document(dressed.glb), glb = path.join(await work(), "plain.glb");
  assert.equal(plain.getRoot().listTextures().length, 0);
  plain.getRoot().listMaterials()[0]!.setExtras({});
  await writeFile(glb, await new NodeIO().writeBinary(plain));
  const ignored = await run("Bake Maps", { Detailed: { glb }, Mesh: dressed }, BAKE), map = await measured(ignored);
  assert.ok(Math.abs(map.red.mean - 0.4) < 0.01 && map.red.spread < 0.003 && map.roughness.spread < 0.001, `no pattern: ${map.red.spread}, ${map.roughness.spread}`);
  assert.ok(await turned(baked, ignored) > 1, "no relief");
});

test("a seed moves the pattern, and a replay writes the same bytes", { skip, timeout: TIMEOUT }, async () => {
  const values = { Color: [0.4, 0.2, 0.1, 1], Roughness: 0.6, Seed: 3 };
  const first = (await bake("Stone Material", values)).baked, again = (await bake("Stone Material", values, true)).baked;
  assert.equal(again.outputs.Mesh!.glb.sha256, first.outputs.Mesh!.glb.sha256);
  const moved = (await bake("Stone Material", { ...values, Seed: 4 })).baked;
  assert.ok(await turned(first, moved) > 1);
  const mesh = asInput(await rock());
  const material = async (Seed: number) => asInput(await run("Stone Material", {}, { ...values, Seed }), "Material");
  assert.equal((await run("Set Material", { Mesh: mesh, Material: await material(3) })).cache, "hit", "an unchanged material reruns nothing");
  assert.equal((await run("Set Material", { Mesh: mesh, Material: await material(5) })).cache, "miss");
});

test("an unbound or misplaced material and a material of another library are refused, and nothing is written", { skip, timeout: TIMEOUT }, async () => {
  const Mesh = asInput(await rock()), Material = asInput(await run("Stone Material", {}), "Material");
  await assert.rejects(run("Set Material", { Mesh }), /^Error: Set Material: material 'Material' is not bound; connect the output of a material group/);
  await assert.rejects(stat(path.join(await work(), `run-${runs}`)), /ENOENT/);
  await assert.rejects(run("Set Material", { Mesh, Material: Mesh }), /input 'Material' expects a material, but received a mesh/);
  await assert.rejects(run("Set Material", { Mesh: Material, Material }), /geometry 'Mesh' expects mesh geometry, but received a material \(Stone Material\)/);
  await assert.rejects(run("Bake Maps", { Detailed: Material, Mesh }, BAKE), /expects mesh geometry, but received a material/);
  // The same GLB with its record's digest changed: made before an edit to the group.
  const text = (await readFile(Material.glb)).toString("latin1"), digest = /"digest":"([0-9a-f]{64})"/.exec(text)![1]!;
  const stale = path.join(await work(), "stale.glb");
  await writeFile(stale, Buffer.from(text.replace(digest, "0".repeat(64)), "latin1"));
  await assert.rejects(run("Set Material", { Mesh, Material: { glb: stale } }), /made by another version of the library; run its group and the steps after it again/);
});
