// The mesh operations beside the Geometry Nodes groups on a real Blender (docs/geometry-nodes.md#mesh-operations): a
// Rock Field simplified to a budget by Simplify Mesh and baked by Bake Maps, chained as Studio chains them. What the
// maps hold is measured here, from the decoded pixels against the unbaked field's own triangles and materials, never
// read from the producer's observations (adapters/blender/mesh_operations.py).
// Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { access, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { Document, NodeIO } from "@gltf-transform/core";
import { listGeometryOperations, runGeometryNodeGroup, type GeometryInput, type GeometryNodeValue, type GeometryNodesRunResult } from "../../../src/geometry-nodes.ts";
import { decodePng } from "../../../src/lod-bake.js";
import { buildStudioLods } from "../../../scripts/studio-lods.ts";

const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const TIMEOUT = 600_000;
type Vec3 = [number, number, number];

let workPromise: Promise<string> | undefined;
const work = () => (workPromise ??= mkdtemp(path.join(os.tmpdir(), "mesh-operations-test-")));
let runs = 0;

async function run(group: string, geometry: Record<string, GeometryInput>, values: Record<string, GeometryNodeValue>, replay = false) {
  return runGeometryNodeGroup({ schemaVersion: 1, group, values, geometry }, {
    outputDirectory: path.join(await work(), `run-${(runs += 1)}`), baseDirectory: await work(), cacheDirectory: path.join(await work(), "cache"),
    ...(replay ? { replay } : {}),
  });
}
const asInput = (result: GeometryNodesRunResult): GeometryInput => ({ glb: result.outputs.Mesh!.glb.path, sidecar: result.outputs.Mesh!.sidecar.path });

// --- Inputs, built here in glTF's frame (+Y up) --------------------------------------------------------------------

async function save(name: string, points: Vec3[], indices: number[]) {
  const document = new Document(), buffer = document.createBuffer();
  const primitive = document.createPrimitive()
    .setAttribute("POSITION", document.createAccessor().setType("VEC3").setArray(new Float32Array(points.flat())).setBuffer(buffer))
    .setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint32Array(indices)).setBuffer(buffer));
  document.createScene().addChild(document.createNode(name).setMesh(document.createMesh(name).addPrimitive(primitive)));
  const file = path.join(await work(), `${name}.glb`);
  await writeFile(file, await new NodeIO().writeBinary(document));
  return { glb: file };
}

/** A 20 m square of gentle ground with one 5 m cliff across it, 80 × 80 quads facing up. */
async function terrain() {
  const cells = 80, points: Vec3[] = [], indices: number[] = [];
  const height = (x: number, z: number) => {
    const t = Math.min(1, Math.max(0, (x + Math.sin(z * 0.5) + 1.5) / 3));
    return 5 * t * t * (3 - 2 * t) + 0.25 * Math.sin(x * 1.3) * Math.cos(z * 1.1);
  };
  for (let i = 0; i <= cells; i += 1) for (let j = 0; j <= cells; j += 1) {
    const x = (i / cells - 0.5) * 20, z = (j / cells - 0.5) * 20;
    points.push([x, height(x, z), z]);
  }
  const at = (i: number, j: number) => i * (cells + 1) + j;
  for (let i = 0; i < cells; i += 1) for (let j = 0; j < cells; j += 1) indices.push(at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i + 1, j));
  return save("terrain", points, indices);
}

/** A lumpy closed stone: an octahedron split three times and pushed onto an ellipsoid. */
async function stone() {
  let faces: Vec3[][] = [];
  for (const x of [1, -1]) for (const y of [1, -1]) for (const z of [1, -1]) {
    const face: Vec3[] = [[x, 0, 0], [0, y, 0], [0, 0, z]];
    faces.push(x * y * z > 0 ? face : [face[0]!, face[2]!, face[1]!]);
  }
  const middle = (a: Vec3, b: Vec3) => a.map((v, k) => (v + b[k]!) / 2) as Vec3;
  for (let round = 0; round < 3; round += 1) faces = faces.flatMap(([a, b, c]) => {
    const [ab, bc, ca] = [middle(a!, b!), middle(b!, c!), middle(c!, a!)];
    return [[a!, ab, ca], [ab, b!, bc], [ca, bc, c!], [ab, bc, ca]];
  });
  const points = faces.flat().map((p) => {
    const length = Math.hypot(...p), [x, y, z] = p.map((v) => v / length) as Vec3, r = 1 + 0.12 * Math.sin(5 * x + 3 * y) * Math.cos(4 * z);
    return [x * r * 0.9, y * r * 0.6, z * r * 0.7] as Vec3;
  });
  return save("stone", points, points.map((_, index) => index));
}

const FIELD = { Spacing: 1.5, Density: 0.4, Seed: 7 };
let fieldPromise: Promise<GeometryNodesRunResult> | undefined;
const field = () => (fieldPromise ??= (async () => run("Rock Field", { Terrain: await terrain(), Rock: await stone() }, FIELD))());
let bakedPromise: Promise<{ low: GeometryNodesRunResult; baked: GeometryNodesRunResult }> | undefined;
const BUDGET = 3000, BAKE = { "Texture Size": 512, Samples: 1, Occlusion: false };
const pipeline = () => (bakedPromise ??= (async () => {
  const low = await run("Simplify Mesh", { Mesh: asInput(await field()) }, { Triangles: BUDGET });
  return { low, baked: await run("Bake Maps", { Detailed: asInput(await field()), Mesh: asInput(low) }, BAKE) };
})());

// --- Measuring, independently of the producer ----------------------------------------------------------------------

type Triangle = { points: Vec3[]; uv: [number, number][]; material: string; color: number[] };
const read = async (result: GeometryNodesRunResult) => new NodeIO().readBinary(new Uint8Array(await readFile(result.outputs.Mesh!.glb.path)));
function triangles(document: Document): Triangle[] {
  return document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives()).flatMap((primitive) => {
    const position = primitive.getAttribute("POSITION")!, uv = primitive.getAttribute("TEXCOORD_0"), indices = primitive.getIndices()!, material = primitive.getMaterial();
    return Array.from({ length: indices.getCount() / 3 }, (_, t) => {
      const corners = [0, 1, 2].map((k) => indices.getScalar(t * 3 + k));
      return {
        points: corners.map((i) => position.getElement(i, []) as Vec3), uv: uv ? corners.map((i) => uv.getElement(i, []) as [number, number]) : [],
        material: material?.getName() ?? "", color: material?.getBaseColorFactor().slice(0, 3) ?? [],
      };
    });
  });
}
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const centre = (points: Vec3[]) => [0, 1, 2].map((k) => mean(points.map((p) => p[k]!))) as Vec3;
const sub = (a: Vec3, b: Vec3) => a.map((v, k) => v - b[k]!) as Vec3;
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec3) => a.map((v) => v / (Math.hypot(...a) || 1)) as Vec3;
const areaVector = ({ points: [a, b, c] }: Triangle) => cross(sub(b!, a!), sub(c!, a!));
const toSrgb = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
function bounds(list: Triangle[]) {
  const points = list.flatMap((t) => t.points);
  return [0, 1, 2].flatMap((k) => [points.reduce((m, p) => Math.min(m, p[k]!), Infinity), points.reduce((m, p) => Math.max(m, p[k]!), -Infinity)]);
}
/** The unbaked field's triangle whose centre is nearest `p`, and how far that is. */
function nearest(source: { at: Vec3; triangle: Triangle }[], p: Vec3) {
  let best = source[0]!, distance = Infinity;
  for (const entry of source) {
    const d = Math.hypot(...sub(entry.at, p));
    if (d < distance) [best, distance] = [entry, d];
  }
  return { ...best, distance };
}

/** A baked result's maps by slot, decoded. */
async function maps(document: Document) {
  const material = document.getRoot().listMaterials()[0]!;
  const decoded = async (texture: ReturnType<typeof material.getNormalTexture>) => {
    assert.ok(texture, "the slot has a map");
    const image = await decodePng(texture.getImage()!);
    return (u: number, v: number) => {
      const x = Math.min(image.width - 1, Math.max(0, Math.floor(u * image.width))), y = Math.min(image.height - 1, Math.max(0, Math.floor(v * image.height)));
      const at = (y * image.width + x) * 4;
      return [0, 1, 2].map((k) => image.pixels[at + k]! / 255) as Vec3;
    };
  };
  return { material, normal: await decoded(material.getNormalTexture()), colour: await decoded(material.getBaseColorTexture()), orm: await decoded(material.getMetallicRoughnessTexture()) };
}

/** How well the maps describe the unbaked field: per baked triangle of some size, the normal map at its centre against
 * the source triangle there, and the base colour against that triangle's material. Spread over the whole mesh, whose
 * triangles are grouped by material. */
function agreement(low: Triangle[], source: Triangle[], normal: (u: number, v: number) => Vec3, colour: (u: number, v: number) => Vec3) {
  const entries = source.map((triangle) => ({ at: centre(triangle.points), triangle }));
  const normals: number[] = [], colours: number[] = [];
  for (const triangle of low.filter((t) => Math.hypot(...areaVector(t)) > 0.02).filter((_, i, all) => i % Math.ceil(all.length / 700) === 0)) {
    const u = mean(triangle.uv.map((p) => p[0])), v = mean(triangle.uv.map((p) => p[1]));
    const found = nearest(entries, centre(triangle.points));
    if (found.distance > 0.35) continue;
    normals.push(dot(unit(normal(u, v).map((c) => c * 2 - 1) as Vec3), unit(areaVector(found.triangle))));
    colours.push(Math.max(...colour(u, v).map((c, k) => Math.abs(c - toSrgb(found.triangle.color[k]!)))));
  }
  assert.ok(normals.length > 200, `enough triangles compared: ${normals.length}`);
  colours.sort((a, b) => a - b);
  return { normal: mean(normals), colour: colours[Math.floor(colours.length * 0.7)]! };
}

// --------------------------------------------------------------------------------------------------------------------

test("the listing offers the mesh operations beside the groups, with mesh sockets", { skip, timeout: TIMEOUT }, async () => {
  const listing = await listGeometryOperations({ cacheDirectory: path.join(await work(), "cache") });
  const operations = listing.groups.filter((group) => group.family === "mesh_operations");
  assert.deepEqual(operations.map((group) => group.name), ["Simplify Mesh", "Bake Maps", "Bake Rock Surface", "Levels of Detail", "Check Levels", "Collision Mesh", "Pack Atlas", "Grade Stone", "Dress Leaves", "Join Plant"]);
  for (const group of operations) {
    assert.equal(group.supported && group.role === "group", true);
    for (const socket of [...group.inputs, ...group.outputs]) assert.equal(socket.geometryKind, socket.type === "GEOMETRY" ? "mesh" : null);
  }
  assert.equal(new Set(listing.groups.map((group) => group.name)).size, listing.groups.length, "no operation hides a group");
});

test("a group's mesh is simplified to its budget and keeps its bounds and materials", { skip, timeout: TIMEOUT }, async () => {
  const source = triangles(await read(await field())), low = triangles(await read((await pipeline()).low));
  assert.ok(source.length > BUDGET * 3, `the field is detailed: ${source.length} triangles`);
  assert.ok(low.length <= BUDGET * 1.03 && low.length > BUDGET * 0.8, `${low.length} triangles for a budget of ${BUDGET}`);
  const before = bounds(source), after = bounds(low);
  for (const [i, value] of before.entries()) assert.ok(Math.abs(value - after[i]!) < 0.3, `bound ${i}: ${after[i]} for ${value}`);
  assert.deepEqual([...new Set(low.map((t) => t.material))].sort(), [...new Set(source.map((t) => t.material))].sort());
});

test("Bake Maps carries the field's shape and paint into one material's maps", { skip, timeout: TIMEOUT }, async () => {
  const { low, baked } = await pipeline();
  const document = await read(baked), list = triangles(document), source = triangles(await read(await field()));
  assert.equal(list.length, triangles(await read(low)).length, "the bake changes no triangle");
  assert.equal(document.getRoot().listMaterials().length, 1);
  const { material, normal, colour, orm } = await maps(document);
  assert.deepEqual(material.getExtras(), { normalMapSpace: "object" });
  assert.equal(material.getOcclusionTexture(), null, "occlusion was not asked for");
  const measured = agreement(list, source, normal, colour);
  assert.ok(measured.normal > 0.85, `the normal map follows the unbaked field: mean cosine ${measured.normal}`);
  assert.ok(measured.colour < 0.06, `the base colour is the field's paint: ${measured.colour}`);
  const [, roughness, metallic] = orm(mean(list[0]!.uv.map((p) => p[0])), mean(list[0]!.uv.map((p) => p[1])));
  assert.ok(Math.abs(roughness - 0.91) < 0.02 && metallic < 0.01, `Rock Field's roughness of 0.91, no metal: ${roughness}, ${metallic}`);
  // The check itself: a map in Blender's frame instead of glTF's, and another material's paint, both fail it.
  const wrong = agreement(list, source, (u, v) => { const [x, y, z] = normal(u, v); return [x, 1 - z, y]; }, () => [0.31, 0.283, 0.24].map(toSrgb) as Vec3);
  assert.ok(wrong.normal < 0.5, `a map in the wrong frame is told apart: ${wrong.normal}`);
  assert.ok(wrong.colour > 0.06, `one flat colour is told apart: ${wrong.colour}`);
});

test("with Occlusion on, the material reads the packed map as its occlusion, and a further step keeps it", { skip, timeout: TIMEOUT }, async () => {
  const { low } = await pipeline();
  const baked = await run("Bake Maps", { Detailed: asInput(await field()), Mesh: asInput(low) }, { "Texture Size": 128, Samples: 1, Margin: 1, Occlusion: true });
  for (const result of [baked, await run("Simplify Mesh", { Mesh: asInput(baked) }, { Triangles: 1200 })]) {
    const [material] = (await read(result)).getRoot().listMaterials();
    assert.ok(material!.getOcclusionTexture(), "the material has an occlusionTexture");
    assert.equal(material!.getOcclusionTexture(), material!.getMetallicRoughnessTexture(), "occlusion is packed with roughness and metallic");
    assert.deepEqual([material!.getOcclusionTextureInfo()!.getTexCoord(), material!.getOcclusionStrength()], [0, 1]);
    const { pixels } = await decodePng(material!.getOcclusionTexture()!.getImage()!), red = Array.from({ length: pixels.length / 4 }, (_, i) => pixels[i * 4]! / 255);
    assert.ok(red.some((v) => v > 0.9) && red.filter((v) => v < 0.7).length > red.length * 0.01, "its red is the rocks' occlusion, not one value");
  }
});

test("a new budget reruns the simplification and the bake, not the group; a replay writes the same bytes", { skip, timeout: TIMEOUT }, async () => {
  const { baked } = await pipeline();
  const again = await run("Rock Field", { Terrain: await terrain(), Rock: await stone() }, FIELD);
  assert.equal(again.cache, "hit");
  const smaller = await run("Simplify Mesh", { Mesh: asInput(again) }, { Triangles: 1500 });
  assert.equal(smaller.cache, "miss");
  assert.ok(smaller.outputs.Mesh!.summary.mesh!.triangles <= 1545);
  const other = await run("Bake Maps", { Detailed: asInput(again), Mesh: asInput(smaller) }, BAKE);
  assert.equal(other.cache, "miss");
  assert.notEqual(other.outputs.Mesh!.glb.sha256, baked.outputs.Mesh!.glb.sha256);
  const replay = await run("Bake Maps", { Detailed: asInput(await field()), Mesh: asInput((await pipeline()).low) }, BAKE, true);
  assert.equal(replay.outputs.Mesh!.glb.sha256, baked.outputs.Mesh!.glb.sha256);
});

test("baked maps pass through a further step unchanged", { skip, timeout: TIMEOUT }, async () => {
  const { baked } = await pipeline();
  const level = await read(await run("Simplify Mesh", { Mesh: asInput(baked) }, { Triangles: 1200 })), before = await read(baked);
  const images = (document: Document) => document.getRoot().listTextures().map((texture) => Buffer.from(texture.getImage()!).toString("base64")).sort();
  assert.equal(images(before).length, 3);
  assert.deepEqual(images(level), images(before));
  assert.deepEqual(level.getRoot().listMaterials()[0]!.getExtras(), { normalMapSpace: "object" });
  assert.ok(level.getRoot().listMaterials()[0]!.getNormalTexture());
});

test("wrong inputs are refused", { skip, timeout: TIMEOUT }, async () => {
  const source = asInput(await field()), { low, baked } = await pipeline();
  const spiral = await run("Spiral", {}, {});
  const curve = { glb: spiral.outputs.Curve!.glb.path, sidecar: spiral.outputs.Curve!.sidecar.path };
  await assert.rejects(run("Simplify Mesh", { Mesh: curve }, {}), /'Mesh' expects mesh geometry, but received curves/);
  await assert.rejects(run("Simplify Mesh", {}, {}), /geometry 'Mesh' is not connected/);
  await assert.rejects(run("Simplify Mesh", { Mesh: source }, { Triangles: 16 }), /stops at \d+ triangles, above the budget of 16/);
  await assert.rejects(run("Bake Maps", { Detailed: source, Mesh: asInput(low) }, { "Texture Size": 1000 }), /power of two, not 1000/);
  // More room between the islands than the maps have (asset-tooling#1266).
  await assert.rejects(run("Bake Maps", { Detailed: source, Mesh: asInput(low) }, { ...BAKE, "Texture Size": 128, Margin: 16 }), /do not fit on a map of 128 pixels with a margin of 16/);
  await assert.rejects(run("Bake Maps", { Detailed: await stone(), Mesh: asInput(low) }, BAKE), /found no detailed mesh behind it|missed the source/);
  await assert.rejects(run("Rock Field", { Terrain: asInput(baked), Rock: await stone() }, FIELD), /bake after the groups/);
});

test("levels are built from the unbaked mesh, not from the baked one", { skip, timeout: TIMEOUT }, async () => {
  const { low, baked } = await pipeline(), root = await mkdtemp(path.join(await work(), "lods-"));
  await assert.rejects(buildStudioLods(asInput(baked).glb, path.join(root, "baked")), /already baked in object space/);
  await assert.rejects(access(path.join(root, "baked")), "a refused build writes no kit");
  // The same mesh before the bake is accepted.
  await access(path.join(await buildStudioLods(asInput(low).glb, path.join(root, "unbaked")), "studio.json"));
});
