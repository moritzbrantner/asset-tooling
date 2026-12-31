// Geometry Nodes groups as pinned, replayable producer steps on a real Blender (asset-tooling#1101,
// docs/geometry-nodes.md). Every check measures the geometry against the request, independently of the producer:
// scattered points lie on the surface and scale with density, tubes have the requested radius and resolution, a boolean
// cut removes exactly the cutter's volume, geometry chains between steps, curves and point clouds keep their topology
// and attributes, replays are byte-identical, the cache is reused and verified, and the wrong Blender fails closed.
// asset-tooling#1106: the listing declares every geometry socket's kind and a wrong kind is rejected before Blender runs;
// a spiral matches its analytic curve and sweeps into a tube around it; points become instances and curves; every
// curve's evaluated polyline (NURBS included) matches an independent evaluation.
// Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER (any Blender: the steps declare the configured version).
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Document, NodeIO, type Node } from "@gltf-transform/core";
import { EXTMeshGPUInstancing } from "@gltf-transform/extensions";
import { validateBytes } from "gltf-validator";
import { configuredBlenderVersion } from "../../../src/blender-recipe-source.ts";
import { installWarmBlender, WarmBlender, withBlenderSteps, type BlenderStep } from "../../../src/blender-warm.ts";
import {
  GEOMETRY_NODES_LIBRARY_PATH, GEOMETRY_NODES_RUNNER_PATH, geometryNodesSources, listGeometryNodeGroups, listGeometryOperations, parseGeometrySidecar, runGeometryNodeGroup, serializeGeometrySidecar,
  type GeometryNodesRequest, type GeometryNodesRunResult, type GeometrySidecar,
} from "../../../src/geometry-nodes.ts";
import { sha256Bytes } from "../../../src/hash.ts";
import { seeded } from "../../../src/seeded.ts";
import { validateJsonSchema } from "../../json-schema-subset.ts";

const ROOT = path.resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const TIMEOUT = 600_000;
type Vec3 = [number, number, number];

let workPromise: Promise<string> | undefined;
const work = () => (workPromise ??= mkdtemp(path.join(os.tmpdir(), "geometry-nodes-test-")));
const cacheDir = async () => path.join(await work(), "cache");
let runs = 0;

async function run(request: Omit<GeometryNodesRequest, "schemaVersion">, extra: { replay?: boolean; out?: string; cache?: string } = {}) {
  const out = extra.out ?? path.join(await work(), `run-${(runs += 1)}`);
  return runGeometryNodeGroup({ schemaVersion: 1, ...request }, {
    outputDirectory: out, baseDirectory: await work(), cacheDirectory: extra.cache ?? await cacheDir(), ...(extra.replay ? { replay: true } : {}),
  });
}

// --- Input geometry, built here in glTF's frame (+Y up) -----------------------------------------------------------

async function save(name: string, bytes: Uint8Array) {
  await writeFile(path.join(await work(), name), bytes);
  return name;
}

/** An axis-aligned box from `min` to `max`, each face its own quad with an outward normal and UVs over [0, 1]. */
async function box(name: string, min: Vec3, max: Vec3, material?: { name: string; color: [number, number, number, number] }) {
  const document = new Document(), buffer = document.createBuffer();
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  for (let axis = 0; axis < 3; axis += 1) for (const side of [-1, 1]) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    const base = positions.length / 3;
    const quad = side > 0 ? [[0, 0], [1, 0], [1, 1], [0, 1]] : [[0, 0], [0, 1], [1, 1], [1, 0]];
    for (const [a, b] of quad) {
      const p = [0, 0, 0];
      p[axis] = side > 0 ? max[axis]! : min[axis]!;
      p[u] = a ? max[u]! : min[u]!;
      p[v] = b ? max[v]! : min[v]!;
      positions.push(...p);
      const n = [0, 0, 0];
      n[axis] = side;
      normals.push(...n);
      uvs.push(a!, b!);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const accessor = (type: "VEC2" | "VEC3", array: Float32Array<ArrayBuffer>) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const primitive = document.createPrimitive()
    .setAttribute("POSITION", accessor("VEC3", new Float32Array(positions))).setAttribute("NORMAL", accessor("VEC3", new Float32Array(normals)))
    .setAttribute("TEXCOORD_0", accessor("VEC2", new Float32Array(uvs)))
    .setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint16Array(indices)).setBuffer(buffer));
  if (material) primitive.setMaterial(document.createMaterial(material.name).setBaseColorFactor(material.color).setRoughnessFactor(0.8).setMetallicFactor(0));
  document.createScene().addChild(document.createNode(name).setMesh(document.createMesh(name).addPrimitive(primitive)));
  return save(`${name}.glb`, await new NodeIO().writeBinary(document));
}

async function emptyGlb() {
  const document = new Document();
  document.createScene("empty");
  return new NodeIO().writeBinary(document);
}

type CurveSpec = { type: "POLY" | "BEZIER" | "NURBS" | "CATMULL_ROM"; points: Vec3[]; cyclic?: boolean; resolution?: number };

/** A GLB (without a mesh unless given one) and a v1 sidecar carrying `curves`, `pointCloud` or both. */
type CurvesData = NonNullable<GeometrySidecar["curves"]>;
async function curvesInput(name: string, curves: CurveSpec[], extra: { pointCloud?: GeometrySidecar["pointCloud"]; pointAttributes?: CurvesData["pointAttributes"]; curveAttributes?: CurvesData["curveAttributes"]; glb?: Uint8Array } = {}) {
  const glb = extra.glb ?? await emptyGlb();
  const offsets = [0];
  for (const curve of curves) offsets.push(offsets.at(-1)! + curve.points.length);
  const sidecar: GeometrySidecar = {
    schema: "geometry-nodes-sidecar-v1", socket: name, frame: "gltf", glb: { sha256: sha256Bytes(glb), byteLength: glb.length },
    mesh: null, instances: null, pointCloud: extra.pointCloud ?? null,
    curves: curves.length === 0 ? null : {
      count: curves.length, pointCount: offsets.at(-1)!, offsets, types: curves.map((c) => c.type), cyclic: curves.map((c) => c.cyclic ?? false),
      resolution: curves.map((c) => c.resolution ?? 12), positions: curves.flatMap((c) => c.points.flat()),
      pointAttributes: extra.pointAttributes ?? [], curveAttributes: extra.curveAttributes ?? [],
    },
  };
  return { glb: await save(`${name}.glb`, glb), sidecar: await save(`${name}.geometry.json`, new TextEncoder().encode(serializeGeometrySidecar(sidecar))), document: sidecar };
}

// --- Reading outputs, independently of the producer ---------------------------------------------------------------

const io = new NodeIO().registerExtensions([EXTMeshGPUInstancing]);

async function output(result: GeometryNodesRunResult, socket: string) {
  const entry = result.outputs[socket];
  assert.ok(entry, `output '${socket}'`);
  const glb = new Uint8Array(await readFile(entry.glb.path));
  const sidecarBytes = await readFile(entry.sidecar.path);
  assert.equal(sha256Bytes(glb), entry.glb.sha256);
  assert.equal(sha256Bytes(sidecarBytes), entry.sidecar.sha256);
  const report = await validateBytes(glb, { format: "glb", writeTimestamp: false, maxIssues: 100, externalResourceFunction: () => Promise.reject(new Error("no external resources")) });
  assert.equal(report.issues.numErrors, 0, `${socket}.glb is valid glTF: ${JSON.stringify(report.issues.messages.filter((m) => m.severity === 0))}`);
  const sidecar = parseGeometrySidecar(JSON.parse(sidecarBytes.toString("utf8")));
  assert.equal(sidecar.schema, "geometry-nodes-sidecar-v2", "outputs are written as v2");
  assert.deepEqual(validateJsonSchema(sidecarSchema, sidecar), [], "the sidecar matches its published schema");
  assert.equal(sidecar.glb.sha256, entry.glb.sha256, "the sidecar pins its GLB");
  return { glb, document: await io.readBinary(glb), sidecar };
}
const sidecarSchema = JSON.parse(await readFile(path.join(ROOT, "schemas/geometry-nodes-sidecar-v2.schema.json"), "utf8"));

/** Every triangle of the document's plain mesh nodes (not instanced), in glTF space. */
function triangles(document: Document): Vec3[][] {
  const result: Vec3[][] = [];
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh || node.getExtension("EXT_mesh_gpu_instancing")) continue;
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute("POSITION")!, indices = primitive.getIndices()!;
      for (let i = 0; i < indices.getCount(); i += 3) {
        result.push([0, 1, 2].map((k) => position.getElement(indices.getScalar(i + k), [0, 0, 0]) as Vec3));
      }
    }
  }
  return result;
}

/** Enclosed volume by the divergence theorem (positive for outward-wound closed meshes). */
function volume(tris: Vec3[][]) {
  let sum = 0;
  for (const [a, b, c] of tris) sum += (a![0] * (b![1] * c![2] - b![2] * c![1]) - a![1] * (b![0] * c![2] - b![2] * c![0]) + a![2] * (b![0] * c![1] - b![1] * c![0])) / 6;
  return sum;
}

function bounds(points: Vec3[]) {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of points) for (let k = 0; k < 3; k += 1) { min[k] = Math.min(min[k]!, p[k]!); max[k] = Math.max(max[k]!, p[k]!); }
  return { min, max };
}

/** True when every edge (positions welded) is shared by exactly two triangles: a closed surface. */
function closed(tris: Vec3[][]) {
  const edges = new Map<string, number>();
  const key = (p: Vec3) => p.join(","); // exact float32 positions, as the interchange welds them
  for (const tri of tris) for (let k = 0; k < 3; k += 1) {
    const [a, b] = [key(tri[k]!), key(tri[(k + 1) % 3]!)].sort();
    edges.set(`${a}|${b}`, (edges.get(`${a}|${b}`) ?? 0) + 1);
  }
  return [...edges.values()].every((uses) => uses === 2);
}

/** The largest U and V extent of any triangle (TEXCOORD_0): a face whose UVs run backwards across a seam spans nearly 1. */
function uvSpan(document: Document) {
  const span = { u: 0, v: 0 };
  for (const primitive of document.getRoot().listMeshes()[0]!.listPrimitives()) {
    const uv = primitive.getAttribute("TEXCOORD_0")!, indices = primitive.getIndices()!;
    for (let i = 0; i < indices.getCount(); i += 3) {
      const corners = [0, 1, 2].map((k) => uv.getElement(indices.getScalar(i + k), [0, 0]));
      span.u = Math.max(span.u, Math.max(...corners.map((c) => c[0]!)) - Math.min(...corners.map((c) => c[0]!)));
      span.v = Math.max(span.v, Math.max(...corners.map((c) => c[1]!)) - Math.min(...corners.map((c) => c[1]!)));
    }
  }
  return span;
}

const triples = (flat: number[]): Vec3[] => Array.from({ length: flat.length / 3 }, (_, i) => [flat[i * 3]!, flat[i * 3 + 1]!, flat[i * 3 + 2]!]);
const near = (a: number, b: number, tolerance: number, what: string) => assert.ok(Math.abs(a - b) <= tolerance, `${what}: ${a} is not within ${tolerance} of ${b}`);
/** A Blender-frame direction (named attributes travel verbatim) in glTF's frame. */
const toGltf = ([x, y, z]: Vec3): Vec3 => [x, z, -y];
function rotate([x, y, z, w]: number[], v: Vec3): Vec3 {
  const t = [2 * (y! * v[2] - z! * v[1]), 2 * (z! * v[0] - x! * v[2]), 2 * (x! * v[1] - y! * v[0])];
  return [v[0] + w! * t[0]! + (y! * t[2]! - z! * t[1]!), v[1] + w! * t[1]! + (z! * t[0]! - x! * t[2]!), v[2] + w! * t[2]! + (x! * t[1]! - y! * t[0]!)];
}

function attribute(sidecar: GeometrySidecar, name: string) {
  const found = sidecar.pointCloud?.attributes.find((a) => a.name === name);
  assert.ok(found, `point attribute '${name}'`);
  return found;
}

// --- Independent curve evaluation (asset-tooling#1106) -------------------------------------------------------------

const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** The distance from `p` to a densely sampled curve (its polyline of segments). */
function distanceTo(curve: Vec3[], p: Vec3) {
  let best = Infinity;
  for (let i = 0; i + 1 < curve.length; i += 1) {
    const a = curve[i]!, b = curve[i + 1]!;
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    const length = ab[0]! ** 2 + ab[1]! ** 2 + ab[2]! ** 2;
    const t = length ? Math.min(1, Math.max(0, (ap[0]! * ab[0]! + ap[1]! * ab[1]! + ap[2]! * ab[2]!) / length)) : 0;
    best = Math.min(best, distance(p, [a[0] + t * ab[0]!, a[1] + t * ab[1]!, a[2] + t * ab[2]!]));
  }
  return best;
}
const sample = (at: (t: number) => Vec3, steps = 4000): Vec3[] => Array.from({ length: steps + 1 }, (_, i) => at(i / steps));
function cubic(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number): Vec3 {
  const s = 1 - t;
  return [0, 1, 2].map((k) => s * s * s * p0[k]! + 3 * s * s * t * p1[k]! + 3 * s * t * t * p2[k]! + t * t * t * p3[k]!) as Vec3;
}
/** Blender's knot vectors for an open NURBS (knots_mode NORMAL: 0, 1, 2, …; ENDPOINT: clamped to the ends). */
const uniformKnots = (points: number, order: number) => Array.from({ length: points + order }, (_, i) => i);
const endpointKnots = (points: number, order: number) =>
  Array.from({ length: points + order }, (_, i) => Math.min(Math.max(i - order + 1, 0), points - order + 1));
/** A rational B-spline at t ∈ [0, 1] over its domain [knots[order − 1], knots[points]], by Cox–de Boor. */
function nurbsPoint(controls: Vec3[], weights: number[], order: number, knots: number[], t: number): Vec3 {
  const low = knots[order - 1]!, high = knots[controls.length]!;
  const u = Math.min(low + t * (high - low), high - 1e-9);
  const basis = (i: number, k: number): number => {
    if (k === 1) return knots[i]! <= u && u < knots[i + 1]! ? 1 : 0;
    const left = knots[i + k - 1]! - knots[i]!, right = knots[i + k]! - knots[i + 1]!;
    return (left ? ((u - knots[i]!) / left) * basis(i, k - 1) : 0) + (right ? ((knots[i + k]! - u) / right) * basis(i + 1, k - 1) : 0);
  };
  const sum: Vec3 = [0, 0, 0];
  let total = 0;
  controls.forEach((p, i) => {
    const w = basis(i, order) * weights[i]!;
    total += w;
    for (let k = 0; k < 3; k += 1) sum[k]! += w * p[k]!;
  });
  return sum.map((v) => v / total) as Vec3;
}
/** Point i of N on the library's spiral (docs/geometry-nodes.md#starter-groups), in glTF's frame. */
function spiralPoint(values: { start: number; end: number; turns: number; height: number }, n: number, i: number): Vec3 {
  const f = i / n, angle = 2 * Math.PI * values.turns * f, radius = values.start + (values.end - values.start) * f;
  return toGltf([radius * Math.cos(angle), radius * Math.sin(angle), values.height * f]);
}
/** Every vertex of a document's plain meshes, once. */
function vertices(document: Document): Vec3[] {
  const seen = new Map<string, Vec3>();
  for (const p of triangles(document).flat()) seen.set(p.join(","), p);
  return [...seen.values()];
}

// --- The library -----------------------------------------------------------------------------------------------

test("the library lists its groups with the interfaces Blender reads from them", { skip, timeout: TIMEOUT }, async () => {
  const listing = await listGeometryNodeGroups({ cacheDirectory: await cacheDir() });
  const { digests } = await geometryNodesSources();
  assert.deepEqual(listing.library, { id: "asset-tooling.geometry-nodes", version: 1, path: GEOMETRY_NODES_LIBRARY_PATH, sha256: digests.library });
  assert.equal(listing.blenderVersion, await configuredBlenderVersion());
  const shape = (sockets: typeof listing.groups[number]["inputs"]) => sockets.map(({ name, type, geometryKind, default: value, min, max, subtype }) =>
    type === "GEOMETRY" ? [name, type, geometryKind] : [name, type, geometryKind, value, min, max, subtype]);
  // The reviewed interfaces, geometry kinds included (docs/geometry-nodes.md#starter-groups): what Studio types its ports by.
  const expected = {
    "Scatter on Surface": {
      inputs: [["Surface", "GEOMETRY", "mesh"], ["Density", "FLOAT", null, 10, 0, 10000, null], ["Seed", "INT", null, 0, 0, 2147483647, null],
        ["Instance", "GEOMETRY", "mesh"], ["Instance Scale", "FLOAT", null, 1, 0, 1000, null], ["Align to Normal", "BOOLEAN", null, true, null, null, null]],
      outputs: [["Points", "GEOMETRY", "points"], ["Instances", "GEOMETRY", "instances"]],
    },
    "Curve to Mesh": {
      inputs: [["Curve", "GEOMETRY", "curve"], ["Radius", "FLOAT", null, 0.1, 0.001, 100, "DISTANCE"], ["Resolution", "INT", null, 8, 3, 256, null],
        ["Fill Caps", "BOOLEAN", null, false, null, null, null]],
      outputs: [["Mesh", "GEOMETRY", "mesh"]],
    },
    "Boolean Cut": {
      inputs: [["Mesh", "GEOMETRY", "mesh"], ["Cutter", "GEOMETRY", "mesh"], ["Hole Tolerant", "BOOLEAN", null, false, null, null, null]],
      outputs: [["Mesh", "GEOMETRY", "mesh"]],
    },
    "Spiral": {
      inputs: [["Start Radius", "FLOAT", null, 1, 0, 1000, "DISTANCE"], ["End Radius", "FLOAT", null, 1, 0, 1000, "DISTANCE"], ["Turns", "FLOAT", null, 2, 0.01, 100, null],
        ["Height", "FLOAT", null, 1, -1000, 1000, "DISTANCE"], ["Resolution", "INT", null, 32, 3, 256, null]],
      outputs: [["Curve", "GEOMETRY", "curve"]],
    },
    "Points to Curve": {
      inputs: [["Points", "GEOMETRY", "points"], ["Cyclic", "BOOLEAN", null, false, null, null, null], ["Smooth", "BOOLEAN", null, false, null, null, null],
        ["Resolution", "INT", null, 12, 1, 256, null]],
      outputs: [["Curve", "GEOMETRY", "curve"]],
    },
    "Instance on Points": {
      inputs: [["Points", "GEOMETRY", "points"], ["Instance", "GEOMETRY", "mesh"], ["Scale", "FLOAT", null, 1, 0, 1000, null], ["Align to Normal", "BOOLEAN", null, false, null, null, null]],
      outputs: [["Instances", "GEOMETRY", "instances"], ["Mesh", "GEOMETRY", "mesh"]],
    },
  };
  // The core's building blocks come first, listed as blocks that never run (asset-tooling#1122).
  const blocks = listing.groups.filter((group) => group.role === "block");
  assert.deepEqual(blocks.map((block) => [block.name, block.family, block.supported, block.digest]), [["Seeded Value", "core", false, digests.core]]);
  assert.deepEqual(blocks[0]!.diagnostics, ["Seeded Value: a building block used inside other groups; it does not run as a step"]);
  assert.deepEqual(blocks[0]!.inputs.map((socket) => socket.name), ["Seed", "Slot", "Index", "Min", "Max"]);
  await assert.rejects(run({ group: "Seeded Value" }), /a building block used inside other groups/);
  const starter = listing.groups.filter((group) => group.family === "starter");
  assert.ok(starter.every((group) => group.role === "group" && group.digest === digests.families.starter), "every starter group has the starter family's digest");
  assert.deepEqual(starter.map((group) => group.name), Object.keys(expected));
  for (const group of starter) {
    assert.equal(group.supported, true, `${group.name}: ${group.diagnostics.join("; ")}`);
    assert.deepEqual(group.diagnostics, []);
    assert.ok(group.description.length > 40, `${group.name} describes itself`);
    assert.deepEqual({ inputs: shape(group.inputs), outputs: shape(group.outputs) }, expected[group.name as keyof typeof expected], group.name);
    for (const socket of [...group.inputs, ...group.outputs]) {
      assert.ok(socket.description.length > 5 && socket.supported && /^Socket_\d+$/.test(socket.identifier), `${group.name}.${socket.name}`);
      assert.equal(socket.geometryKind === null, socket.type !== "GEOMETRY", `${group.name}.${socket.name}: a kind exactly on geometry sockets`);
    }
    assert.ok(group.inputs.every((socket) => socket.geometryKind !== "instances"), "inputs never declare instances");
  }
  assert.equal(await listGeometryNodeGroups({ cacheDirectory: await cacheDir() }), listing, "listed once per library digest and Blender");
});

test("Seeded Value draws the seed function's numbers bit for bit, and no library tree uses Random Value", { skip, timeout: TIMEOUT }, async () => {
  const directory = await mkdtemp(path.join(await work(), "seeded-"));
  // [seed, slot, min, max, count]: plain, negative and extreme seeds and slots, a narrow and a negative range.
  const cases: Array<[number, number, number, number, number]> = [
    [0, 0, 0, 1, 64], [5404, 3, -0.12, 0.42, 256], [-1, 7, 0, 6.2831855, 64], [2147483647, -2147483648, 8, 12.999, 32], [123, 4, -1, 1, 1000],
  ];
  await writeFile(path.join(directory, "cases.json"), JSON.stringify(cases));
  const result = Bun.spawnSync([process.env.ASSET_TOOLING_BLENDER!, "--background", "--factory-startup", "--python-exit-code", "1", "--python",
    path.join(ROOT, "test/blender/recipes/geometry_nodes_seeded.py"), "--", path.join(ROOT, GEOMETRY_NODES_LIBRARY_PATH), directory,
    path.join(directory, "cases.json")], { stdout: "pipe", stderr: "pipe" });
  assert.equal(result.exitCode, 0, result.stderr.toString().slice(-3000));
  const report = JSON.parse(await readFile(path.join(directory, "result.json"), "utf8")) as {
    randomValueNodes: string[]; values: Array<{ case: number[]; indexed: number[]; constant: number[] }>;
  };
  assert.deepEqual(report.randomValueNodes, [], "every library number comes from Seeded Value (Decision 5.1.i1121)");
  for (const { case: [seed, slot, low, high], indexed, constant } of report.values) {
    const port = indexed.map((_, index) => seeded(seed!, slot!, index, low, high));
    assert.deepEqual(indexed, port, `seed ${seed}, slot ${slot}: Blender and src/seeded.ts agree`);
    assert.deepEqual(constant, [seeded(seed!, slot!, 7, low, high)], "a linked constant Index replaces the element's index");
  }
});

// --- Scatter on Surface ----------------------------------------------------------------------------------------

const SURFACE = { min: [-0.5, 0, -0.2] as Vec3, max: [0.5, 0.5, 0.2] as Vec3 };
const SURFACE_AREA = 2 * (1 * 0.5 + 1 * 0.4 + 0.5 * 0.4);

test("Scatter on Surface puts its points on the surface, as many as the density asks, where the seed says", { skip, timeout: TIMEOUT }, async () => {
  const surface = { glb: await box("surface", SURFACE.min, SURFACE.max) };
  const scatter = (density: number, seed: number) => run({ group: "Scatter on Surface", values: { Density: density, Seed: seed }, geometry: { Surface: surface } });
  const sparse = await output(await scatter(50, 1), "Points");
  const dense = await output(await scatter(200, 1), "Points");
  const reseeded = await output(await scatter(50, 2), "Points");
  for (const [name, result] of [["sparse", sparse], ["dense", dense], ["reseeded", reseeded]] as const) {
    assert.equal(result.sidecar.mesh, null);
    assert.equal(result.sidecar.instances, null);
    assert.equal(result.sidecar.curves, null);
    assert.equal(result.document.getRoot().listMeshes().length, 0, `${name}: points stay a point cloud, not a mesh`);
  }
  const count = (r: typeof sparse) => r.sidecar.pointCloud!.count;
  const expected = SURFACE_AREA * 50;
  assert.ok(count(sparse) > expected * 0.6 && count(sparse) < expected * 1.4, `about ${expected} points at 50/m²: ${count(sparse)}`);
  const ratio = count(dense) / count(sparse);
  assert.ok(ratio > 3 && ratio < 5, `four times the density gives about four times the points: ${count(dense)} / ${count(sparse)}`);
  assert.notDeepEqual(reseeded.sidecar.pointCloud!.positions, sparse.sidecar.pointCloud!.positions, "another seed moves the points");

  const centre: Vec3 = [0, 0.25, 0], half: Vec3 = [0.5, 0.25, 0.2];
  for (const result of [sparse, dense, reseeded]) {
    const points = triples(result.sidecar.pointCloud!.positions);
    const normals = triples(attribute(result.sidecar, "surface_normal").data as number[]).map(toGltf);
    points.forEach((p, i) => {
      const reach = [0, 1, 2].map((k) => Math.abs(p[k]! - centre[k]!) / half[k]!);
      near(Math.max(...reach), 1, 1e-5, `point ${i} lies on the box surface (${p})`);
      // Its surface normal is the outward normal of the face it lies on.
      const face = reach.indexOf(Math.max(...reach));
      const outward: Vec3 = [0, 0, 0];
      outward[face] = Math.sign(p[face]! - centre[face]!);
      for (let k = 0; k < 3; k += 1) near(normals[i]![k]!, outward[k]!, 1e-5, `point ${i} normal`);
    });
    // Every point carries the named attributes Geometry Nodes gave it.
    assert.deepEqual(result.sidecar.pointCloud!.attributes.map((a) => [a.name, a.type]), [["UVMap", "FLOAT2"], ["id", "INT"], ["radius", "FLOAT"], ["surface_normal", "FLOAT_VECTOR"]]);
  }
});

test("Scatter on Surface instances its Instance geometry on every point through EXT_mesh_gpu_instancing", { skip, timeout: TIMEOUT }, async () => {
  const surface = { glb: await box("surface", SURFACE.min, SURFACE.max) };
  const pebble = { glb: await box("pebble", [-0.05, 0, -0.05], [0.05, 0.2, 0.05], { name: "pebble", color: [0.4, 0.4, 0.45, 1] }) };
  const scattered = await run({ group: "Scatter on Surface", values: { Density: 30, Seed: 4, "Instance Scale": 0.5 }, geometry: { Surface: surface, Instance: pebble } });
  const points = await output(scattered, "Points");
  const instances = await output(scattered, "Instances");
  const positions = triples(points.sidecar.pointCloud!.positions);
  const normals = triples(attribute(points.sidecar, "surface_normal").data as number[]).map(toGltf);
  const nodes = instances.document.getRoot().listNodes().filter((node: Node) => node.getExtension("EXT_mesh_gpu_instancing"));
  assert.equal(nodes.length, 1, "one instanced mesh");
  const extension = nodes[0]!.getExtension<any>("EXT_mesh_gpu_instancing")!;
  const translation = extension.getAttribute("TRANSLATION"), rotation = extension.getAttribute("ROTATION"), scale = extension.getAttribute("SCALE");
  assert.equal(translation.getCount(), positions.length, "an instance per point");
  assert.deepEqual(instances.sidecar.instances, {
    count: positions.length, references: [{ reference: 0, count: positions.length }],
    attributes: (["UVMap", "id", "surface_normal"] as const).map((name) => ({ name, semantic: `_${name}`, domain: "INSTANCE", type: ({ UVMap: "FLOAT2", id: "INT", surface_normal: "FLOAT_VECTOR" } as const)[name] })),
  });
  assert.equal(extension.getAttribute("_surface_normal").getCount(), positions.length, "named instance attributes travel as custom attributes");
  for (let i = 0; i < positions.length; i += 1) {
    const t = translation.getElement(i, [0, 0, 0]), r = rotation.getElement(i, [0, 0, 0, 1]), s = scale.getElement(i, [0, 0, 0]);
    for (let k = 0; k < 3; k += 1) near(t[k], positions[i]![k]!, 1e-6, `instance ${i} sits on its point`);
    for (let k = 0; k < 3; k += 1) near(s[k], 0.5, 1e-6, `instance ${i} scale`);
    // Blender's +Z (glTF +Y) follows the surface normal.
    const up = rotate(r, [0, 1, 0]);
    for (let k = 0; k < 3; k += 1) near(up[k]!, normals[i]![k]!, 1e-4, `instance ${i} aligned to the surface`);
  }
  const pebbleMesh = nodes[0]!.getMesh()!;
  const pebbleBounds = bounds(pebbleMesh.listPrimitives().flatMap((p) => { const a = p.getAttribute("POSITION")!; return Array.from({ length: a.getCount() }, (_, i) => a.getElement(i, [0, 0, 0]) as Vec3); }));
  for (let k = 0; k < 3; k += 1) {
    near(pebbleBounds.min[k]!, [-0.05, 0, -0.05][k]!, 1e-6, "the instanced mesh is the pebble");
    near(pebbleBounds.max[k]!, [0.05, 0.2, 0.05][k]!, 1e-6, "the instanced mesh is the pebble");
  }
  assert.equal(pebbleMesh.listPrimitives()[0]!.getMaterial()?.getName(), "pebble");

  const upright = await output(await run({ group: "Scatter on Surface", values: { Density: 30, Seed: 4, "Align to Normal": false }, geometry: { Surface: surface, Instance: pebble } }), "Instances");
  const fixed = upright.document.getRoot().listNodes().find((node: Node) => node.getExtension("EXT_mesh_gpu_instancing"))!.getExtension<any>("EXT_mesh_gpu_instancing")!.getAttribute("ROTATION");
  for (let i = 0; i < fixed.getCount(); i += 1) near(Math.abs(fixed.getElement(i, [0, 0, 0, 0])[3]), 1, 1e-6, "without alignment every instance is upright");
});

// --- Curve to Mesh ---------------------------------------------------------------------------------------------

test("Curve to Mesh sweeps a tube of the requested radius and resolution along every curve type", { skip, timeout: TIMEOUT }, async () => {
  const line = await curvesInput("line", [{ type: "POLY", points: [[0, 0, 0], [2, 0, 0]] }]);
  const tube = async (values: Record<string, number | boolean>, curve = line) => output(await run({ group: "Curve to Mesh", values, geometry: { Curve: { glb: curve.glb, sidecar: curve.sidecar } } }), "Mesh");
  for (const [radius, resolution] of [[0.1, 6], [0.3, 12]] as const) {
    const result = await tube({ Radius: radius, Resolution: resolution });
    assert.equal(result.sidecar.mesh!.points, 2 * resolution, `a ring of ${resolution} vertices per curve point`);
    assert.equal(result.sidecar.mesh!.faces, resolution, "one quad per profile segment");
    const vertices = triangles(result.document).flat();
    for (const p of vertices) {
      near(Math.hypot(p[1], p[2]), radius, 1e-5, `every vertex is ${radius} m from the curve`);
      assert.ok(Math.abs(p[0]) < 1e-6 || Math.abs(p[0] - 2) < 1e-6, `vertices sit at the curve's ends: ${p}`);
    }
    const uv = result.document.getRoot().listMeshes()[0]!.listPrimitives()[0]!.getAttribute("TEXCOORD_0")!;
    const us = Array.from({ length: uv.getCount() }, (_, i) => uv.getElement(i, [0, 0]));
    near(Math.min(...us.map((c) => c[0]!)), 0, 1e-6, "U starts at the curve's start");
    near(Math.max(...us.map((c) => c[0]!)), 1, 1e-6, "U ends at the curve's end");
    near(Math.max(...us.map((c) => 1 - c[1]!)), 1, 1e-6, "V runs once around the profile");
    const span = uvSpan(result.document);
    assert.ok(span.v <= 1 / resolution + 1e-6, `no face runs backwards around the seam: V span ${span.v}`);
    near(span.u, 1, 1e-6, "one segment spans the whole curve");
    assert.deepEqual(result.sidecar.mesh!.uvMaps, ["UVMap"]);
  }
  const capped = await tube({ Radius: 0.2, Resolution: 6, "Fill Caps": true });
  assert.equal(capped.sidecar.mesh!.faces, 6 + 2, "two hexagonal caps");
  const tris = triangles(capped.document);
  assert.ok(closed(tris), "a capped tube is closed");
  near(volume(tris), (3 * Math.sqrt(3) / 2) * 0.2 * 0.2 * 2, 1e-5, "a hexagonal prism's volume");

  const square = await curvesInput("square", [{ type: "POLY", cyclic: true, points: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] }]);
  const ring = await tube({ Radius: 0.1, Resolution: 8 }, square);
  assert.equal(ring.sidecar.mesh!.points, 4 * 8);
  assert.ok(closed(triangles(ring.document)), "a cyclic curve sweeps a closed ring");
  const ringSpan = uvSpan(ring.document);
  assert.ok(ringSpan.u <= 0.25 + 1e-6 && ringSpan.v <= 1 / 8 + 1e-6, `the closing segment and the profile seam wrap forward: ${JSON.stringify(ringSpan)}`);

  // The curve's type and resolution reach Blender: an open Bezier segment evaluates to resolution + 1 points.
  const bezier = (resolution: number) => curvesInput(`bezier-${resolution}`, [{ type: "BEZIER", resolution, points: [[0, 0, 0], [2, 0, 0]] }], {
    pointAttributes: [
      { name: "handle_left", domain: "POINT", type: "FLOAT_VECTOR", data: [-0.5, 0, 0, 1.5, 0.5, 0] },
      { name: "handle_right", domain: "POINT", type: "FLOAT_VECTOR", data: [0.5, 0.5, 0, 2.5, 0, 0] },
    ],
  });
  for (const resolution of [4, 8]) {
    const bent = await tube({ Radius: 0.05, Resolution: 3 }, await bezier(resolution));
    assert.equal(bent.sidecar.mesh!.points, (resolution + 1) * 3, `a Bezier of resolution ${resolution}`);
    assert.ok(bounds(triangles(bent.document).flat()).max[1] > 0.1, "the handles bend the curve upward");
  }
});

// --- Boolean Cut -----------------------------------------------------------------------------------------------

test("Boolean Cut removes exactly the cutter's volume and keeps both meshes' materials and UVs", { skip, timeout: TIMEOUT }, async () => {
  const block = { glb: await box("block", [-1, -1, -1], [1, 1, 1], { name: "stone", color: [0.6, 0.58, 0.55, 1] }) };
  const corner = { glb: await box("corner", [0, 0, 0], [2, 2, 2], { name: "cut", color: [0.9, 0.2, 0.1, 1] }) };
  const far = { glb: await box("far", [3, 3, 3], [4, 4, 4], { name: "cut", color: [0.9, 0.2, 0.1, 1] }) };
  const blockVolume = volume(triangles(await io.readBinary(new Uint8Array(await readFile(path.join(await work(), block.glb))))));
  near(blockVolume, 8, 1e-9, "the volume check measures the uncut block");

  const cut = await output(await run({ group: "Boolean Cut", geometry: { Mesh: block, Cutter: corner } }), "Mesh");
  const tris = triangles(cut.document);
  near(volume(tris), 7, 1e-5, "the cut removes the 1 m³ corner");
  assert.ok(closed(tris), "the result is closed");
  const box3 = bounds(tris.flat());
  assert.deepEqual([box3.min, box3.max], [[-1, -1, -1], [1, 1, 1]], "the block's extent stays");
  for (const tri of tris) {
    const c = [0, 1, 2].map((k) => (tri[0]![k]! + tri[1]![k]! + tri[2]![k]!) / 3);
    assert.ok(c.some((v) => v <= 1e-6), `no face inside the cutter: centroid ${c}`);
  }
  assert.deepEqual(cut.sidecar.mesh!.materials, ["stone", "cut"], "the block's material and, on the cut faces, the cutter's");
  const byMaterial = new Map(cut.document.getRoot().listMeshes()[0]!.listPrimitives().map((p) => [p.getMaterial()!.getName(), p]));
  assert.ok(byMaterial.get("cut")!.getIndices()!.getCount() >= 3 * 6, "the three cut faces take the cutter's material");
  assert.ok(byMaterial.get("stone")!.getAttribute("TEXCOORD_0"), "UVs travel");

  const missed = await output(await run({ group: "Boolean Cut", geometry: { Mesh: block, Cutter: far } }), "Mesh");
  near(volume(triangles(missed.document)), 8, 1e-5, "a cutter outside the block removes nothing");
});

// --- Chaining --------------------------------------------------------------------------------------------------

test("a chain passes geometry between steps: curve, tube, cut tube, points on the cut tube", { skip, timeout: TIMEOUT }, async () => {
  const radius = 0.3, resolution = 16;
  const line = await curvesInput("axis", [{ type: "POLY", points: [[0, 0, 0], [2, 0, 0]] }]);
  const tube = await run({ group: "Curve to Mesh", values: { Radius: radius, Resolution: resolution, "Fill Caps": true }, geometry: { Curve: { glb: line.glb, sidecar: line.sidecar } } });
  const tubeMesh = await output(tube, "Mesh");
  const tubeVolume = volume(triangles(tubeMesh.document));
  near(tubeVolume, (resolution / 2) * radius * radius * Math.sin((2 * Math.PI) / resolution) * 2, 1e-5, "the tube's volume");

  const half = { glb: await box("half", [1, -1, -1], [3, 1, 1]) };
  const cut = await run({ group: "Boolean Cut", geometry: { Mesh: { glb: tube.outputs.Mesh!.glb.path, sidecar: tube.outputs.Mesh!.sidecar.path }, Cutter: half } });
  const cutMesh = await output(cut, "Mesh");
  const tris = triangles(cutMesh.document);
  near(volume(tris), tubeVolume / 2, 1e-5, "half the tube remains");
  near(bounds(tris.flat()).max[0], 1, 1e-6, "cut at x = 1");
  near(bounds(tris.flat()).min[0], 0, 1e-6, "from the tube's start");
  assert.ok(closed(tris), "the cut tube is closed");
  assert.deepEqual(cutMesh.sidecar.mesh!.uvMaps, ["UVMap"], "the tube's UVs travel through the cut");

  const scattered = await output(await run({ group: "Scatter on Surface", values: { Density: 200, Seed: 9 }, geometry: { Surface: { glb: cut.outputs.Mesh!.glb.path, sidecar: cut.outputs.Mesh!.sidecar.path } } }), "Points");
  const points = triples(scattered.sidecar.pointCloud!.positions);
  const inner = radius * Math.cos(Math.PI / resolution);
  assert.ok(points.length > 50, `points on the cut tube: ${points.length}`);
  for (const p of points) {
    const r = Math.hypot(p[1], p[2]);
    const onCap = (Math.abs(p[0]) < 1e-5 || Math.abs(p[0] - 1) < 1e-5) && r <= radius + 1e-5;
    const onSide = p[0] > -1e-5 && p[0] < 1 + 1e-5 && r >= inner - 1e-5 && r <= radius + 1e-5;
    assert.ok(onCap || onSide, `point ${p} lies on the cut tube`);
  }
});

// --- Geometry kinds (asset-tooling#1106) ---------------------------------------------------------------------------

const blobCount = async (cache: string) => (await readdir(path.join(cache, "v1", "blobs")).catch(() => [])).length;
const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

test("an input of the wrong geometry kind is rejected before Blender runs, naming the socket, the kind and what arrived", { skip, timeout: TIMEOUT }, async () => {
  const cache = path.join(await work(), "kind-cache");
  await listGeometryNodeGroups({ cacheDirectory: cache });
  const block = { glb: await box("kind-block", [0, 0, 0], [1, 1, 1]) };
  const line = await curvesInput("kind-line", [{ type: "POLY", points: [[0, 0, 0], [1, 0, 0]] }]);
  const cloud = await curvesInput("kind-cloud", [], { pointCloud: { count: 3, positions: [0, 0, 0, 1, 0, 0, 0, 0, 1], attributes: [] } });
  const blockBytes = new Uint8Array(await readFile(path.join(await work(), block.glb)));
  const mixed = await curvesInput("kind-mixed", [{ type: "POLY", points: [[0, 0, 0], [1, 0, 0]] }], { glb: blockBytes });
  const given = {
    mesh: { input: block, received: "a mesh \\(12 triangles\\)" },
    curve: { input: { glb: line.glb, sidecar: line.sidecar }, received: "curves \\(1 curve, 2 points\\)" },
    points: { input: { glb: cloud.glb, sidecar: cloud.sidecar }, received: "a point cloud \\(3 points\\)" },
    mixed: { input: { glb: mixed.glb, sidecar: mixed.sidecar }, received: "a mesh \\(12 triangles\\) and curves \\(1 curve, 2 points\\)" },
  };
  // Every geometry input of the library, given geometry of another kind (and Curve to Mesh mixed content).
  const cases: Array<[string, string, string, keyof typeof given]> = [
    ["Scatter on Surface", "Surface", "mesh", "curve"], ["Scatter on Surface", "Instance", "mesh", "points"],
    ["Curve to Mesh", "Curve", "curve", "mesh"], ["Curve to Mesh", "Curve", "curve", "points"], ["Curve to Mesh", "Curve", "curve", "mixed"],
    ["Boolean Cut", "Mesh", "mesh", "curve"], ["Boolean Cut", "Cutter", "mesh", "points"],
    ["Street Sweep", "Curve", "curve", "mesh"],
    ["Rock Field", "Terrain", "mesh", "curve"], ["Rock Field", "Rock", "mesh", "points"],
    ["Points to Curve", "Points", "points", "mesh"], ["Set Material", "Mesh", "mesh", "curve"],
    ["Instance on Points", "Points", "points", "curve"], ["Instance on Points", "Instance", "mesh", "points"],
    // Town House's parts read bays, sills and places as points, the eaves as a curve, and windows and parts as meshes.
    ["Door", "Bays", "points", "mesh"], ["Windows", "Bays", "points", "curve"], ["Windows", "Gable Bays", "points", "mesh"],
    ["Windows", "Window", "mesh", "points"], ["Windows", "Wide Window", "mesh", "curve"], ["Windows", "Gable Window", "mesh", "points"],
    ["Walls", "Bays", "points", "mesh"], ["Timber Frame", "Bays", "points", "curve"], ["Wall Stones", "Bays", "points", "mesh"],
    ["Flower Boxes", "Sills", "points", "mesh"], ["Roof", "Eaves", "curve", "points"], ["Roof", "Eaves", "curve", "mesh"],
    ["Dormers", "Places", "points", "curve"], ["Chimneys", "Places", "points", "mesh"],
    ...Array.from({ length: 10 }, (_, part): [string, string, string, keyof typeof given] => ["Join Parts", `Part ${part + 1}`, "mesh", part % 2 ? "curve" : "points"]),
    ["Repeat Part", "Part", "mesh", "curve"], ["Part Bounds", "Part", "mesh", "points"],
    ["Varied Array", "Part", "mesh", "curve"], ["Varied Array", "Alternate", "mesh", "points"],
    ["Place Part", "Part", "mesh", "points"],
    ["Surface Sides", "Part", "mesh", "points"], ["Surface Sides", "Lining", "mesh", "curve"],
    ...["Remove Hidden Faces", "Smooth By Angle", "Box Projection UV", "Trim Sheet UV", "Wind Weights",
      "Rain Streaks", "Soot Deposits", "Edge Wear", "Metal Oxidation", "Surface Scratches", "Raised Trim", "Warning Decal"
    ].map((name): [string,string,string,keyof typeof given] => [name, "Part", "mesh", "curve"]),
    ["Radial Repeat", "Part", "mesh", "curve"], ["Wheel Bounds", "Part", "mesh", "points"],
    ["Climbing Stems", "Surface", "mesh", "curve"], ["Climbing Stems", "Feet", "points", "mesh"],
    ["Ivy Leaves", "Stems", "curve", "mesh"], ["Ivy Leaves", "Leaf", "mesh", "points"],
    ...Array.from({ length: 12 }, (_, i): [string, string, string, keyof typeof given] => ["Fit Parts", `Piece ${i + 1}`, "mesh", i % 2 ? "curve" : "points"]),
  ];
  const listing = await listGeometryNodeGroups({ cacheDirectory: cache });
  const inputs = listing.groups.flatMap((group) => group.inputs.filter((socket) => socket.type === "GEOMETRY").map((socket) => `${group.name}.${socket.name}`));
  assert.deepEqual([...new Set(cases.map(([group, socket]) => `${group}.${socket}`))].sort(), inputs.sort(), "every geometry input of the library is covered");
  const blobs = await blobCount(cache);
  for (const [group, socket, kind, wrong] of cases) {
    const out = path.join(await work(), `kind-${slugOf(group)}-${slugOf(socket)}-${wrong}`);
    // A material input must be bound before any content is read (test/blender/recipes/shader-materials.test.ts).
    const bound = group === "Set Material" ? { Material: block } : {};
    await assert.rejects(run({ group, geometry: { [socket]: given[wrong].input, ...bound } }, { cache, out }),
      new RegExp(`^Error: ${group}: geometry '${socket}' expects ${kind} geometry, but received ${given[wrong].received}$`), `${group}.${socket} ← ${wrong}`);
    await assert.rejects(stat(out), /ENOENT/, `${group}.${socket} ← ${wrong}: nothing is written`);
  }
  assert.equal(await blobCount(cache), blobs, "Blender ran no step for a rejected input");
  // Control: the same files on sockets of their kind run in Blender (each adds its output to the cache).
  await run({ group: "Curve to Mesh", geometry: { Curve: given.curve.input } }, { cache });
  await run({ group: "Instance on Points", geometry: { Points: given.points.input, Instance: block } }, { cache });
  await run({ group: "Boolean Cut", geometry: { Mesh: block } }, { cache });
  assert.equal(await blobCount(cache), blobs + 3, "accepted inputs do reach Blender");
});

// --- Spiral, Points to Curve and Instance on Points (asset-tooling#1106) -----------------------------------------------

test("Spiral's points lie on the analytic spiral, and their count follows Resolution × Turns", { skip, timeout: TIMEOUT }, async () => {
  const cases = [
    { values: { "Start Radius": 1, "End Radius": 1, Turns: 2, Height: 1, Resolution: 16 }, n: 32 },
    { values: { "Start Radius": 1, "End Radius": 1, Turns: 2, Height: 1, Resolution: 40 }, n: 80 },
    { values: { "Start Radius": 0.5, "End Radius": 2, Turns: 1.5, Height: -0.75, Resolution: 12 }, n: 18 },
    { values: { "Start Radius": 3, "End Radius": 0, Turns: 2.5, Height: 0, Resolution: 7 }, n: 17 },
  ];
  for (const { values, n } of cases) {
    const result = await output(await run({ group: "Spiral", values }), "Curve");
    const curves = result.sidecar.curves!;
    assert.deepEqual([result.sidecar.mesh, result.sidecar.instances, result.sidecar.pointCloud], [null, null, null], "only a curve");
    assert.deepEqual([curves.count, curves.types, curves.cyclic], [1, ["POLY"], [false]]);
    assert.equal(curves.pointCount, n + 1, `floor(${values.Resolution} × ${values.Turns}) + 1 points`);
    const shape = { start: values["Start Radius"], end: values["End Radius"], turns: values.Turns, height: values.Height };
    triples(curves.positions).forEach((p, i) => {
      const expected = spiralPoint(shape, n, i);
      near(distance(p, expected), 0, 2e-5, `${JSON.stringify(values)}: point ${i} ${p} is the analytic ${expected}`);
    });
    assert.deepEqual(curves.evaluated, { pointCount: n + 1, offsets: [0, n + 1], positions: curves.positions }, "a poly curve evaluates to its own points");
  }
  const defaults = await output(await run({ group: "Spiral" }), "Curve");
  assert.equal(defaults.sidecar.curves!.pointCount, 32 * 2 + 1, "the defaults: 32 points per turn, two turns");
});

test("a spiral sweeps into a tube around the analytic spiral: curves flow from group to group", { skip, timeout: TIMEOUT }, async () => {
  const shape = { start: 1, end: 1, turns: 1.5, height: 2 };
  const spiral = await run({ group: "Spiral", values: { "Start Radius": 1, "End Radius": 1, Turns: 1.5, Height: 2, Resolution: 24 } });
  const n = 36;
  const analytic = Array.from({ length: n + 1 }, (_, i) => spiralPoint(shape, n, i));
  for (const [radius, resolution] of [[0.05, 8], [0.1, 5]] as const) {
    const tube = await output(await run({
      group: "Curve to Mesh", values: { Radius: radius, Resolution: resolution },
      geometry: { Curve: { glb: spiral.outputs.Curve!.glb.path, sidecar: spiral.outputs.Curve!.sidecar.path } },
    }), "Mesh");
    assert.equal(tube.sidecar.mesh!.points, (n + 1) * resolution, "a ring per spiral point");
    const rings = new Map<number, number>();
    for (const v of vertices(tube.document)) {
      const distances = analytic.map((p) => distance(p, v));
      const nearest = distances.indexOf(Math.min(...distances));
      near(distances[nearest]!, radius, 1e-5, `tube vertex ${v} is ${radius} m from the analytic spiral`);
      rings.set(nearest, (rings.get(nearest) ?? 0) + 1);
    }
    assert.deepEqual([...rings.keys()].sort((a, b) => a - b), analytic.map((_, i) => i), "every spiral point has a ring");
    assert.ok([...rings.values()].every((count) => count === resolution), `each ring has ${resolution} vertices`);
  }
});

test("Instance on Points puts one instance on every scattered point: points are useful downstream", { skip, timeout: TIMEOUT }, async () => {
  const surface = { glb: await box("iop-surface", SURFACE.min, SURFACE.max) };
  const pebble = { glb: await box("iop-pebble", [-0.05, 0, -0.05], [0.05, 0.2, 0.05], { name: "pebble", color: [0.4, 0.4, 0.45, 1] }) };
  const scatter = await run({ group: "Scatter on Surface", values: { Density: 40, Seed: 11 }, geometry: { Surface: surface } });
  const points = await output(scatter, "Points");
  const positions = triples(points.sidecar.pointCloud!.positions);
  const normals = triples(attribute(points.sidecar, "surface_normal").data as number[]).map(toGltf);
  assert.ok(positions.length > 20, `points to instance on: ${positions.length}`);
  const fromPoints = { glb: scatter.outputs.Points!.glb.path, sidecar: scatter.outputs.Points!.sidecar.path };

  const placed = await run({ group: "Instance on Points", values: { Scale: 0.5, "Align to Normal": true }, geometry: { Points: fromPoints, Instance: pebble } });
  const instances = await output(placed, "Instances");
  const nodes = instances.document.getRoot().listNodes().filter((node: Node) => node.getExtension("EXT_mesh_gpu_instancing"));
  assert.equal(nodes.length, 1, "one instanced mesh");
  const extension = nodes[0]!.getExtension<any>("EXT_mesh_gpu_instancing")!;
  const translation = extension.getAttribute("TRANSLATION"), rotation = extension.getAttribute("ROTATION"), scale = extension.getAttribute("SCALE");
  assert.equal(translation.getCount(), positions.length, "one instance per point");
  assert.equal(instances.sidecar.instances!.count, positions.length);
  for (let i = 0; i < positions.length; i += 1) {
    const t = translation.getElement(i, [0, 0, 0]) as Vec3;
    near(distance(t, positions[i]!), 0, 1e-6, `instance ${i} sits on point ${i}`);
    for (const s of scale.getElement(i, [0, 0, 0])) near(s, 0.5, 1e-6, `instance ${i} scale`);
    const up = rotate(rotation.getElement(i, [0, 0, 0, 1]), [0, 1, 0]);
    near(distance(up, normals[i]!), 0, 1e-4, `instance ${i}: +Z follows the point's surface normal`);
  }
  // The realized Mesh: twelve pebble triangles per point, each pebble around its point.
  const mesh = await output(placed, "Mesh");
  assert.equal(mesh.sidecar.mesh!.triangles, positions.length * 12, "a pebble per point, realized");
  assert.equal(mesh.sidecar.mesh!.points, positions.length * 8);
  const reach = 0.5 * Math.hypot(0.05, 0.2, 0.05) + 1e-5;
  for (const v of vertices(mesh.document)) assert.ok(Math.min(...positions.map((p) => distance(p, v))) <= reach, `realized vertex ${v} belongs to a point's pebble`);
  assert.deepEqual(mesh.sidecar.mesh!.materials, ["pebble"]);

  const upright = await output(await run({ group: "Instance on Points", geometry: { Points: fromPoints, Instance: pebble } }), "Instances");
  const fixed = upright.document.getRoot().listNodes().find((node: Node) => node.getExtension("EXT_mesh_gpu_instancing"))!.getExtension<any>("EXT_mesh_gpu_instancing")!.getAttribute("ROTATION");
  assert.equal(fixed.getCount(), positions.length);
  for (let i = 0; i < fixed.getCount(); i += 1) near(Math.abs(fixed.getElement(i, [0, 0, 0, 0])[3]), 1, 1e-6, "without alignment every instance is upright");
});

test("Points to Curve joins points in order; smooth gives a NURBS whose evaluated polyline is the analytic curve", { skip, timeout: TIMEOUT }, async () => {
  const controls: Vec3[] = [[0, 0, 0], [1, 1, 0], [2, 0, 0.5], [3, 1, 0], [4, 0, 0], [5, 0.5, 1]];
  const cloud = await curvesInput("p2c-cloud", [], { pointCloud: { count: 6, positions: controls.flat(), attributes: [{ name: "tag", domain: "POINT", type: "INT", data: [10, 11, 12, 13, 14, 15] }] } });
  const points = { glb: cloud.glb, sidecar: cloud.sidecar };
  const curveOf = async (values: Record<string, number | boolean>) => (await output(await run({ group: "Points to Curve", values, geometry: { Points: points } }), "Curve")).sidecar.curves!;

  const poly = await curveOf({});
  assert.deepEqual([poly.count, poly.types, poly.cyclic], [1, ["POLY"], [false]]);
  assert.deepEqual(triples(poly.positions), controls, "the points in point order");
  assert.deepEqual(poly.pointAttributes.find((a) => a.name === "tag")?.data, [10, 11, 12, 13, 14, 15], "point attributes travel onto the curve");
  assert.deepEqual(poly.evaluated!.positions, poly.positions, "a poly curve evaluates to its points");
  const loop = await curveOf({ Cyclic: true });
  assert.deepEqual([loop.cyclic, loop.evaluated!.pointCount], [[true], 6], "a cyclic poly curve does not repeat its start");

  const analytic = sample((t) => nurbsPoint(controls, controls.map(() => 1), 4, endpointKnots(6, 4), t));
  for (const resolution of [4, 10]) {
    const smooth = await curveOf({ Smooth: true, Resolution: resolution });
    assert.deepEqual(smooth.types, ["NURBS"]);
    assert.deepEqual(triples(smooth.positions), controls, "the points are the control points");
    assert.deepEqual(smooth.curveAttributes.filter((a) => a.name === "nurbs_order" || a.name === "knots_mode").map((a) => [a.name, a.data]),
      [["knots_mode", [1]], ["nurbs_order", [4]]], "cubic, endpoint knots");
    const evaluated = triples(smooth.evaluated!.positions);
    assert.equal(evaluated.length, resolution * (6 - 4 + 1) + 1, `resolution ${resolution}: resolution × (points − order + 1) + 1 evaluated points`);
    for (const p of evaluated) near(distanceTo(analytic, p), 0, 1e-4, `evaluated point ${p} lies on the analytic B-spline`);
    near(distance(evaluated[0]!, controls[0]!), 0, 1e-6, "it starts on the first point");
    near(distance(evaluated.at(-1)!, controls.at(-1)!), 0, 1e-6, "and ends on the last");
    // The evaluated polyline covers the whole curve: no analytic sample is far from it.
    assert.ok(analytic.every((p) => distanceTo(evaluated, p) < 0.1), "the polyline follows the curve from end to end");
  }
  // Negative control for the check above: the inner control points are not on the curve.
  assert.ok(controls.slice(1, -1).every((p) => distanceTo(analytic, p) > 0.05), "the control polygon is not the curve");

  // Downstream, Curve to Mesh sweeps the evaluated curve, not the control polygon.
  const smooth = await run({ group: "Points to Curve", values: { Smooth: true, Resolution: 10 }, geometry: { Points: points } });
  const evaluated = triples((await output(smooth, "Curve")).sidecar.curves!.evaluated!.positions);
  const tube = await output(await run({ group: "Curve to Mesh", values: { Radius: 0.05, Resolution: 6 }, geometry: { Curve: { glb: smooth.outputs.Curve!.glb.path, sidecar: smooth.outputs.Curve!.sidecar.path } } }), "Mesh");
  assert.equal(tube.sidecar.mesh!.points, evaluated.length * 6, "a ring per evaluated point");
  for (const v of vertices(tube.document)) near(Math.min(...evaluated.map((p) => distance(p, v))), 0.05, 1e-4, `tube vertex ${v} is the radius from the evaluated curve`);
});

test("a NURBS curve with custom knots cannot travel and fails naming the curve", { skip, timeout: TIMEOUT }, async () => {
  const custom = await curvesInput("custom-knots", [{ type: "NURBS", points: [[0, 0, 0], [1, 1, 0], [2, 0, 0], [3, 1, 0]] }], {
    curveAttributes: [{ name: "knots_mode", domain: "CURVE", type: "INT8", data: [4] }],
  });
  const out = path.join(await work(), "custom-knots");
  await assert.rejects(run({ group: "Curve to Mesh", geometry: { Curve: { glb: custom.glb, sidecar: custom.sidecar } } }, { out }),
    /running 'Curve to Mesh': input 'Curve': NURBS curve 0 has custom knots, which the sidecar cannot carry/);
  await assert.rejects(stat(out), /ENOENT/, "nothing is written");
});

test("a curve chain (Spiral → Curve to Mesh) replays byte for byte and is reused unchanged from the cache", { skip, timeout: TIMEOUT }, async () => {
  const cache = path.join(await work(), "chain-cache");
  const spiralRequest = { group: "Spiral", values: { "Start Radius": 0.8, "End Radius": 1.2, Turns: 2.25, Height: 1.5, Resolution: 20 } };
  const chain = async (extra: { replay?: boolean; cache?: string }, request = spiralRequest) => {
    const spiral = await run(request, extra);
    const tube = await run({ group: "Curve to Mesh", values: { Radius: 0.07, Resolution: 9, "Fill Caps": true },
      geometry: { Curve: { glb: spiral.outputs.Curve!.glb.path, sidecar: spiral.outputs.Curve!.sidecar.path } } }, extra);
    return { spiral, tube, files: { spiral: await files(spiral), tube: await files(tube) } };
  };
  const first = await chain({ cache });
  assert.deepEqual([first.spiral.cache, first.tube.cache], ["miss", "miss"]);
  const reused = await chain({ cache });
  assert.deepEqual([reused.spiral.cache, reused.tube.cache], ["hit", "hit"], "an unchanged chain is reused");
  assert.deepEqual(reused.files, first.files, "with the original bytes");
  const replayed = await chain({ replay: true });
  const again = await chain({ replay: true });
  assert.deepEqual([replayed.spiral.cache, replayed.tube.cache], ["miss", "miss"], "a replay runs Blender");
  assert.deepEqual(replayed.files, first.files, "Blender reproduces both steps' outputs and receipts byte for byte");
  assert.deepEqual(again.files, first.files);
  const receipt = JSON.parse(await readFile(first.tube.receipt.path, "utf8"));
  assert.deepEqual(receipt.identity.geometry.Curve.sidecar, { sha256: first.spiral.outputs.Curve!.sidecar.sha256, byteLength: first.spiral.outputs.Curve!.sidecar.byteLength },
    "the tube's identity names the spiral it swept");

  const turned = await chain({ cache }, { ...spiralRequest, values: { ...spiralRequest.values, Turns: 2.5 } });
  assert.deepEqual([turned.spiral.cache, turned.tube.cache], ["miss", "miss"], "a changed spiral misses, and so does the tube it feeds");
  assert.notEqual(turned.tube.outputs.Mesh!.glb.sha256, first.tube.outputs.Mesh!.glb.sha256);
});

// --- Interchange ---------------------------------------------------------------------------------------------

function codec(mode: string, directory: string, ...inputs: string[]) {
  const blender = process.env.ASSET_TOOLING_BLENDER!;
  const script = path.join(ROOT, "test/blender/recipes/geometry_nodes_codec.py");
  const result = Bun.spawnSync([blender, "--background", "--factory-startup", "--python-exit-code", "1", "--python", script, "--",
    path.dirname(path.join(ROOT, GEOMETRY_NODES_RUNNER_PATH)), mode, directory, ...inputs], { stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`codec ${mode} failed: ${result.stderr.toString().slice(-3000)}`);
  return readFile(path.join(directory, "result.json"), "utf8").then(JSON.parse);
}

test("curves and point clouds survive the sidecar round trip with their topology and attributes", { skip, timeout: TIMEOUT }, async () => {
  const directory = await mkdtemp(path.join(await work(), "codec-"));
  const nice = [0, 0.2, 0.4, 0.6, 0.8, 1];
  const input = await curvesInput("strands", [
    { type: "POLY", points: [[0, 0, 0], [1, 0, 0], [1, 1, 0]], resolution: 12 },
    { type: "BEZIER", cyclic: true, resolution: 5, points: [[0, 0, 1], [1, 0, 1]] },
    { type: "NURBS", resolution: 7, points: [[0, 2, 0], [1, 2.5, 0], [2, 2, 0], [3, 2.5, 0]] },
    { type: "CATMULL_ROM", resolution: 3, points: [[0, 3, 0], [1, 3.5, 0]] },
  ], {
    pointAttributes: [
      { name: "handle_left", domain: "POINT", type: "FLOAT_VECTOR", data: [0, 0, 0, 0, 0, 0, 0, 0, 0, -0.5, 0, 1, 0.5, 0.5, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
      { name: "handle_right", domain: "POINT", type: "FLOAT_VECTOR", data: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 0, 1, 1.5, -0.5, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
      { name: "handle_type_left", domain: "POINT", type: "INT8", data: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
      { name: "handle_type_right", domain: "POINT", type: "INT8", data: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
      { name: "nurbs_weight", domain: "POINT", type: "FLOAT", data: [1, 1, 1, 1, 1, 1, 0.5, 2, 1, 1, 1] },
      { name: "radius", domain: "POINT", type: "FLOAT", data: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1] },
      { name: "strand_id", domain: "POINT", type: "INT", data: [-2147483648, 2147483647, 7, -7, 0, 1, 2, 3, 4, 5, 6] },
      { name: "tilt", domain: "POINT", type: "FLOAT", data: [0, 0.25, 0.5, 0, 0, 0, 0, 0, 0, 0, 1] },
      { name: "wind", domain: "POINT", type: "FLOAT_VECTOR", data: Array.from({ length: 33 }, (_, i) => i / 8) },
    ],
    curveAttributes: [
      { name: "colour", domain: "CURVE", type: "FLOAT_COLOR", data: [1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 0.5, 0.25, 0.25, 0.25, 1] },
      { name: "nurbs_order", domain: "CURVE", type: "INT8", data: [4, 4, 3, 4] },
      { name: "selected", domain: "CURVE", type: "BOOLEAN", data: [true, false, true, false] },
    ],
    pointCloud: {
      count: 3, positions: [0, 0, 0, 1, 2, 3, -1.5, 0.25, 8],
      attributes: [
        { name: "byte_tint", domain: "POINT", type: "BYTE_COLOR", data: [...nice.slice(0, 4), ...nice.slice(1, 5), ...nice.slice(2, 6)] },
        { name: "flag", domain: "POINT", type: "BOOLEAN", data: [true, false, true] },
        { name: "frame", domain: "POINT", type: "FLOAT4X4", data: Array.from({ length: 48 }, (_, i) => (i % 5 === 0 ? 1 : i / 16)) },
        { name: "orientation", domain: "POINT", type: "QUATERNION", data: [1, 0, 0, 0, 0, 1, 0, 0, 0.5, 0.5, 0.5, 0.5] },
        { name: "pair", domain: "POINT", type: "INT32_2D", data: [1, -1, 2147483647, -2147483648, 0, 3] },
        { name: "radius", domain: "POINT", type: "FLOAT", data: [0.01, 0.02, 0.03] },
        { name: "uv", domain: "POINT", type: "FLOAT2", data: [0.125, 0.5, 0.75, 1, 0, 0.0625] },
        { name: "variant", domain: "POINT", type: "INT8", data: [-128, 0, 127] },
      ],
    },
  });
  const result = await codec("sidecar", directory, path.join(await work(), input.sidecar), path.join(await work(), input.glb));
  assert.deepEqual(result.objects, ["CURVES", "POINTCLOUD"], "curves stay curves and points stay a point cloud");
  assert.equal(result.summary.mesh, null, "nothing is meshed");
  const written = parseGeometrySidecar(result.sidecar);
  assert.equal(written.schema, "geometry-nodes-sidecar-v2", "a v1 input is written back as v2");
  const { socket: _s, glb: _g, schema: _v, curves: writtenCurves, ...back } = written;
  const { socket: _t, glb: _h, schema: _w, curves: sentCurves, ...sent } = input.document;
  const { evaluated, ...backCurves } = writtenCurves!;
  assert.deepEqual({ ...back, curves: backCurves }, { ...sent, curves: sentCurves }, "every point, range, type, cyclic flag, resolution and attribute comes back as sent");

  // Each curve's evaluated polyline, against an independent evaluation of its control data.
  assert.ok(evaluated, "v2 carries the evaluated polylines");
  const polyline = (curve: number) => triples(evaluated.positions.slice(evaluated.offsets[curve]! * 3, evaluated.offsets[curve + 1]! * 3));
  const controls = (curve: number) => triples(sentCurves!.positions.slice(sentCurves!.offsets[curve]! * 3, sentCurves!.offsets[curve + 1]! * 3));
  assert.deepEqual(polyline(0), controls(0), "a poly curve is its own points");
  // The cyclic Bezier: 2 segments at resolution 5, no repeated start; every point on the analytic cubic segments.
  const left = triples(sentCurves!.pointAttributes.find((a) => a.name === "handle_left")!.data as number[]).slice(3, 5);
  const right = triples(sentCurves!.pointAttributes.find((a) => a.name === "handle_right")!.data as number[]).slice(3, 5);
  const [b0, b1] = controls(1) as [Vec3, Vec3];
  const bezier = [...sample((t) => cubic(b0, right[0]!, left[1]!, b1, t)), ...sample((t) => cubic(b1, right[1]!, left[0]!, b0, t))];
  assert.equal(polyline(1).length, 2 * 5, "a cyclic Bezier of two segments at resolution 5");
  for (const p of polyline(1)) near(distanceTo(bezier, p), 0, 1e-4, `Bezier point ${p} lies on the analytic curve`);
  // The rational NURBS (order 3, uniform knots, weights 1, 0.5, 2, 1): every evaluated point on the analytic curve,
  // the curve covered from end to end, and the control polygon off it, so drawing the controls is not drawing the curve.
  const nurbsControls = controls(2);
  const nurbs = sample((t) => nurbsPoint(nurbsControls, [1, 0.5, 2, 1], 3, uniformKnots(4, 3), t));
  const evaluatedNurbs = polyline(2);
  assert.equal(evaluatedNurbs.length, 7 * (4 - 3 + 1) + 1, "resolution × (points − order + 1) + 1 evaluated points");
  for (const p of evaluatedNurbs) near(distanceTo(nurbs, p), 0, 1e-4, `NURBS point ${p} lies on the analytic curve`);
  near(distance(evaluatedNurbs[0]!, nurbs[0]!), 0, 1e-5, "the evaluated NURBS starts where the analytic one does");
  near(distance(evaluatedNurbs.at(-1)!, nurbs.at(-1)!), 0, 1e-5, "and ends where it does");
  assert.ok(nurbsControls.slice(1, 3).every((p) => distanceTo(nurbs, p) > 0.05), "the inner control points are off the curve");
  assert.equal(polyline(3).length, 3 + 1, "a Catmull-Rom segment at resolution 3");
});

test("a mesh keeps its point, face and corner attributes, UV maps, materials and shading through GLB", { skip, timeout: TIMEOUT }, async () => {
  const directory = await mkdtemp(path.join(await work(), "codec-"));
  const result = await codec("mesh", directory);
  // The GLBs are valid glTF: 32-bit integer attributes (`big`, `pair`) travel as UNSIGNED_SHORT pairs, since glTF forbids
  // UNSIGNED_INT custom vertex attributes (asset-tooling#1106).
  for (const name of ["first", "second", "third"]) {
    const glb = new Uint8Array(await readFile(path.join(directory, `${name}.glb`)));
    const report = await validateBytes(glb, { format: "glb", writeTimestamp: false, maxIssues: 100, externalResourceFunction: () => Promise.reject(new Error("no external resources")) });
    assert.equal(report.issues.numErrors, 0, `${name}.glb is valid glTF: ${JSON.stringify(report.issues.messages.filter((m) => m.severity === 0))}`);
  }
  assert.deepEqual(result.points, [16, 16], "welded back to the same points");
  assert.deepEqual(result.faces, [9, 18], "quads arrive as triangles");
  assert.deepEqual(result.materials, ["stone", "moss"]);
  assert.deepEqual(result.uvMaps, ["UVMap", "Detail"]);
  assert.equal(result.image[0], result.image[1], "the packed base colour image travels byte for byte");
  assert.deepEqual(Object.keys(result.after).sort(), Object.keys(result.before).sort());
  for (const name of Object.keys(result.before)) assert.deepEqual(result.after[name], result.before[name], `attribute '${name}' (domain, type and every value)`);
  assert.equal(result.second, result.third, "after the first triangulation a read and a write reproduce the GLB byte for byte");
  assert.equal(result.sidecarsEqual, true);
});

test("a group with an unsupported socket is listed with diagnostics naming each socket and refuses to run", { skip, timeout: TIMEOUT }, async () => {
  const result = await codec("unsupported", await mkdtemp(path.join(await work(), "codec-")));
  assert.equal(result.described.supported, false);
  const diagnostics = result.described.diagnostics.join("\n");
  for (const expected of [
    "input socket 'Target' has unsupported type OBJECT", "input socket 'Turn' has unsupported type ROTATION",
    "input socket 'Offset' defaults to the implicit field POSITION", "output socket 'Area' has type FLOAT",
  ]) {
    assert.match(diagnostics, new RegExp(expected.replace(/[()]/g, "\\$&")));
    assert.match(result.error, new RegExp(expected.replace(/[()]/g, "\\$&")), "the run refuses with the same diagnostic");
  }
  const sockets = Object.fromEntries([...result.described.inputs, ...result.described.outputs].map((s: { name: string; supported: boolean }) => [s.name, s.supported]));
  assert.deepEqual(sockets, { Mesh: true, Target: false, Turn: false, Offset: false, Strength: true, Area: false });

  // A geometry kind table that disagrees with the interface makes the group unsupported, naming each socket.
  assert.equal(result.kinds.supported, false);
  assert.deepEqual([...result.kinds.diagnostics].sort(), [
    "Kinds: geometry input socket 'Cutter' declares no geometry kind",
    "Kinds: geometry input socket 'Strands' declares instances, but input instances arrive realized as a mesh",
    "Kinds: geometry input socket 'Surface' declares the unknown geometry kind 'volume'",
    "Kinds: geometry output socket 'Result' declares no geometry kind",
    "Kinds: input socket 'Scale' has type FLOAT but declares the geometry kind 'mesh'",
    "Kinds: the geometry kind table names the input socket 'Ghost', which the group does not have",
  ]);
  assert.ok([...result.kinds.inputs, ...result.kinds.outputs].every((s: { geometryKind: unknown }) => s.geometryKind === null), "no kind is listed from a bad table");
});

// --- Replay, cache and fail-closed checks --------------------------------------------------------------------------

async function files(result: GeometryNodesRunResult) {
  const paths = [...Object.values(result.outputs).flatMap((o) => [o.glb.path, o.sidecar.path]), result.receipt.path];
  return Object.fromEntries(await Promise.all(paths.map(async (file) => [path.basename(file), sha256Bytes(await readFile(file))])));
}

test("the same request replays byte for byte, an unchanged request reuses the cache and a changed one misses", { skip, timeout: TIMEOUT }, async () => {
  const cache = path.join(await work(), "replay-cache");
  const line = await curvesInput("replay-line", [{ type: "POLY", points: [[0, 0, 0], [1, 1, 0], [2, 0, 0]] }]);
  const request = { group: "Curve to Mesh", values: { Radius: 0.15, Resolution: 7 }, geometry: { Curve: { glb: line.glb, sidecar: line.sidecar } } };
  const first = await run(request, { cache });
  assert.equal(first.cache, "miss");
  const reused = await run(request, { cache });
  assert.equal(reused.cache, "hit", "an unchanged request is reused");
  assert.equal(reused.cacheKey, first.cacheKey);
  assert.deepEqual(await files(reused), await files(first), "the reused outputs and receipt are the original bytes");
  const replayed = await run(request, { replay: true });
  const again = await run(request, { replay: true });
  assert.equal(replayed.cache, "miss", "a replay runs Blender");
  assert.deepEqual(await files(replayed), await files(first), "Blender reproduces every output and the receipt byte for byte");
  assert.deepEqual(await files(again), await files(first));

  const receipt = JSON.parse(await readFile(first.receipt.path, "utf8"));
  const { digests } = await geometryNodesSources();
  assert.equal(receipt.cacheKey, first.cacheKey);
  assert.equal(receipt.identity.schema, "geometry-nodes-run-v2");
  assert.deepEqual([receipt.identity.library.family, receipt.identity.library.sha256], ["starter", digests.families.starter],
    "the receipt names the group's family and its digest (the core and the starter module), not the whole library's");
  assert.equal(receipt.identity.group, "Curve to Mesh");
  assert.deepEqual(receipt.identity.values, { Radius: 0.15, Resolution: 7, "Fill Caps": false }, "and every input value");
  assert.deepEqual(receipt.identity.geometry.Curve.glb, { sha256: sha256Bytes(await readFile(path.join(await work(), line.glb))), byteLength: (await stat(path.join(await work(), line.glb))).size });
  assert.equal(receipt.identity.blenderVersion, await configuredBlenderVersion(), "and the Blender version");
  assert.match(receipt.blender.buildHash, /^[0-9a-f]+$/);

  // Rewriting the same outputs leaves the files alone.
  const before = await stat(first.receipt.path);
  await run(request, { cache, out: path.dirname(first.receipt.path) });
  assert.equal((await stat(first.receipt.path)).mtimeMs, before.mtimeMs, "identical outputs are not rewritten");

  const wider = await run({ ...request, values: { ...request.values, Radius: 0.25 } }, { cache });
  assert.equal(wider.cache, "miss", "a changed value misses");
  assert.notEqual(wider.cacheKey, first.cacheKey);
  assert.notEqual(wider.outputs.Mesh!.glb.sha256, first.outputs.Mesh!.glb.sha256);
  const moved = await curvesInput("replay-moved", [{ type: "POLY", points: [[0, 0, 0], [1, 1.5, 0], [2, 0, 0]] }]);
  const changedInput = await run({ ...request, geometry: { Curve: { glb: moved.glb, sidecar: moved.sidecar } } }, { cache });
  assert.equal(changedInput.cache, "miss", "changed input geometry misses");
  assert.notEqual(changedInput.cacheKey, first.cacheKey);
});

test("a tampered cache blob, a sidecar of another GLB and another Blender all fail closed", { skip, timeout: TIMEOUT }, async () => {
  const cache = path.join(await work(), "tamper-cache");
  const line = await curvesInput("tamper-line", [{ type: "POLY", points: [[0, 0, 0], [2, 0, 0]] }]);
  const request = { group: "Curve to Mesh", values: { Radius: 0.2 }, geometry: { Curve: { glb: line.glb, sidecar: line.sidecar } } };
  const first = await run(request, { cache });
  const receipt = JSON.parse(await readFile(first.receipt.path, "utf8"));
  const blob = path.join(cache, "v1", "blobs", receipt.generation.outputSha256);
  const original = await readFile(blob);
  await writeFile(blob, Buffer.concat([original.subarray(0, original.length - 2), Buffer.from(" \n")]));
  const out = path.join(await work(), "tampered");
  await assert.rejects(run(request, { cache, out }), /generation cache blob hash mismatch/, "a cached blob that no longer matches its hash is rejected");
  await assert.rejects(stat(path.join(out, "mesh.glb")), /ENOENT/, "and nothing is written");
  await writeFile(blob, original);
  assert.equal((await run(request, { cache })).cache, "hit", "the restored blob is reused again");

  const block = { glb: await box("tamper-block", [0, 0, 0], [1, 1, 1]) };
  await assert.rejects(run({ ...request, geometry: { Curve: { glb: block.glb, sidecar: line.sidecar } } }),
    /geometry 'Curve': the sidecar .* belongs to another GLB/, "a sidecar is bound to its GLB");

  const configured = await configuredBlenderVersion();
  const [major, minor, patch] = configured.split(".").map(Number);
  const other = `${major}.${minor}.${patch! + 1}`;
  await assert.rejects(run({ ...request, blenderVersion: other }, { out: path.join(await work(), "other-blender") }),
    new RegExp(`Blender ${configured.replace(/\./g, "\\.")} does not match declared blenderVersion ${other.replace(/\./g, "\\.")}`),
    "a request pinned to another Blender fails closed");
  await assert.rejects(stat(path.join(await work(), "other-blender", "mesh.glb")), /ENOENT/);

  // The diagnostic should match the entire Studio palette as new families are registered.
  const palette = await listGeometryOperations({ cacheDirectory: await cacheDir() });
  const choices = palette.groups.filter(group => group.role === "group").map(group => `'${group.name}'`);
  assert.ok(choices.includes("'Rock Field'"));
  await assert.rejects(run({ group: "Extrude" }), {
    message: `the library has no group named 'Extrude'; it has ${choices.join(", ")}`,
  });
  await assert.rejects(run({ ...request, values: { Radius: 1000 } }), /Curve to Mesh: input 'Radius' is 1000, outside 0.001..100/);
});

test("the CLI runs one request file and lists the library", { skip, timeout: TIMEOUT }, async () => {
  const directory = await mkdtemp(path.join(await work(), "cli-"));
  const line = await curvesInput("cli-line", [{ type: "POLY", points: [[0, 0, 0], [2, 0, 0]] }]);
  // Geometry paths in a request file resolve against the file's directory.
  const requestFile = path.join(directory, "request.json");
  await writeFile(requestFile, JSON.stringify({ schemaVersion: 1, group: "Curve to Mesh", values: { Radius: 0.2 }, geometry: { Curve: { glb: `../${line.glb}`, sidecar: `../${line.sidecar}` } } }));
  const cli = (...args: string[]) => {
    const result = Bun.spawnSync(["bun", path.join(ROOT, "scripts/geometry-nodes.ts"), ...args], { cwd: os.tmpdir(), stdout: "pipe", stderr: "pipe", env: process.env });
    return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
  };
  const ran = cli("run", requestFile, "--out", path.join(directory, "out"), "--cache-dir", await cacheDir());
  assert.equal(ran.code, 0, ran.stderr);
  const printed = JSON.parse(ran.stdout) as GeometryNodesRunResult;
  const api = await run({ group: "Curve to Mesh", values: { Radius: 0.2 }, geometry: { Curve: { glb: line.glb, sidecar: line.sidecar } } });
  assert.equal(printed.cacheKey, api.cacheKey, "the CLI and the API run the same request");
  assert.equal(sha256Bytes(await readFile(path.join(directory, "out", "mesh.glb"))), api.outputs.Mesh!.glb.sha256);
  assert.equal(sha256Bytes(await readFile(path.join(directory, "out", "geometry-nodes.receipt.json"))), api.receipt.sha256);

  // Two requests as one graph on one warm Blender: the second reads the first one's output from --out.
  const [tube, scatter] = [path.join(directory, "tube.json"), path.join(directory, "scatter.json")];
  await writeFile(tube, await readFile(requestFile));
  await writeFile(scatter, JSON.stringify({ schemaVersion: 1, group: "Scatter on Surface", values: { Density: 20, Seed: 3 }, geometry: { Surface: { glb: "warm/tube/mesh.glb" } } }));
  const warm = cli("run", tube, scatter, "--out", path.join(directory, "warm"), "--cache-dir", path.join(directory, "warm-cache"), "--warm");
  assert.equal(warm.code, 0, warm.stderr);
  const results = JSON.parse(warm.stdout) as Record<string, GeometryNodesRunResult>;
  assert.deepEqual([Object.keys(results), results.tube!.receipt.sha256], [["tube", "scatter"], printed.receipt.sha256]);
  assert.ok(Object.keys(results.scatter!.outputs).length > 0);
  assert.match(warm.stderr, /geometry_nodes\.py#Curve to Mesh: checked, [\d.]+ s\n.*geometry_nodes\.py#Scatter on Surface: checked/);

  const listed = cli("list", "--cache-dir", await cacheDir());
  assert.equal(listed.code, 0, listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout).groups.filter((g: { family: string }) => g.family === "starter").map((g: { name: string }) => g.name),
    ["Scatter on Surface", "Curve to Mesh", "Boolean Cut", "Spiral", "Points to Curve", "Instance on Points"]);

  await writeFile(requestFile, JSON.stringify({ schemaVersion: 1, group: "Curve to Mesh", values: { Radius: -1 } }));
  const refused = cli("run", requestFile, "--out", path.join(directory, "refused"));
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /input 'Radius' is -1, outside/);

  const blend = path.join(directory, "library.blend");
  const saved = cli("library", "--blend", blend);
  assert.equal(saved.code, 0, saved.stderr);
  const header = (await readFile(blend)).subarray(0, 7).toString("latin1");
  assert.ok(header === "BLENDER" || header.startsWith("(µ/ý"), `a .blend file: ${JSON.stringify(header)}`);
});

test("a warm Blender runs the steps byte for byte as cold runs do", { skip, timeout: TIMEOUT }, async () => {
  const surface = { glb: await box("warm-surface", SURFACE.min, SURFACE.max) };
  const line = await curvesInput("warm-line", [{ type: "POLY", points: [[0, 0, 0], [2, 0, 0]] }]);
  const requests = [
    { group: "Scatter on Surface", values: { Density: 40, Seed: 3 }, geometry: { Surface: surface, Instance: surface } },
    { group: "Curve to Mesh", values: { Radius: 0.2, Resolution: 9 }, geometry: { Curve: { glb: line.glb, sidecar: line.sidecar } } },
    // A curve output: its evaluated polylines come from a scratch object, which must leave the warm session as it found it.
    { group: "Spiral", values: { Turns: 1.25, Resolution: 10 } },
  ];
  const cold = await Promise.all(requests.map((request) => run(request, { replay: true }).then(files)));
  const pool = await new WarmBlender({ workers: 1 }).start();
  const installed = installWarmBlender(pool, { check: "always" });
  const steps: BlenderStep[] = [];
  try {
    const warm = await withBlenderSteps(steps, undefined, async () => {
      const results = [];
      for (const request of requests) results.push(await files(await run(request, { replay: true })));
      return results;
    });
    assert.deepEqual(warm, cold, "the warm outputs and receipts are the cold ones");
  } finally {
    installed.restore();
    await pool.close();
  }
  const runSteps = steps.filter((step) => step.asset === "geometry-nodes.run");
  assert.equal(runSteps.length, 3);
  assert.ok(runSteps.every((step) => step.mode === "checked" && !step.reason), `warm and cold agree: ${JSON.stringify(runSteps)}`);
});

test("Surface Sides reverses winding or uses a separate finished lining without reversing its fittings", { skip, timeout: TIMEOUT }, async () => {
  const part = { glb: await box("shell", [-1, -1, -1], [1, 1, 1]) };
  const lining = { glb: await box("fitting", [0, 0, 0], [1, 1, 1]) };
  for (const [mode, lined, expected] of [[0, true, 8], [1, false, -8], [2, false, 0], [1, true, 1], [2, true, 9]] as const) {
    const geometry = lined ? { Part: part, Lining: lining } : { Part: part };
    const { document } = await output(await run({ group: "Surface Sides", geometry, values: { Mode: mode } }), "Mesh");
    const faces = triangles(document);
    assert.equal(faces.length, mode === 2 ? 24 : 12);
    near(volume(faces), expected, 1e-5, "signed volume records face orientation and selected branches");
    for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
      assert.ok(primitive.getAttribute("TEXCOORD_0"));
      const normals = primitive.getAttribute("NORMAL")!, positions = primitive.getAttribute("POSITION")!;
      const indices = primitive.getIndices()!;
      for (let i = 0; i < indices.getCount(); i += 3) {
        const index = indices.getScalar(i);
        const point = positions.getElement(index, [0, 0, 0]);
        const normal = normals.getElement(index, [0, 0, 0]);
        const axis = normal.findIndex((component) => Math.abs(component) > 0.99);
        assert.ok(axis >= 0);
        const u = (axis + 1) % 3, v = (axis + 2) % 3;
        const b = positions.getElement(indices.getScalar(i + 1), [0, 0, 0]);
        const c = positions.getElement(indices.getScalar(i + 2), [0, 0, 0]);
        assert.ok(normal[axis]! * ((b[u]! - point[u]!) * (c[v]! - point[v]!) - (b[v]! - point[v]!) * (c[u]! - point[u]!)) > 0);
      }
    }
  }
});

test("Varied Array keeps each fitting and its UVs together as a grid grows", { skip, timeout: TIMEOUT }, async () => {
  const part = { glb: await box("slab", [-.25, 0, -.25], [.25, 1, .25], { name: "oak", color: [.5, .2, .1, 1] }) };
  const alternate = { glb: await box("cap", [-.25, 0, -.25], [.25, .6, .25], { name: "stone", color: [.4, .4, .4, 1] }) };
  for (const count of [2, 3]) {
    const values = { Seed: 71, Count: count, Rows: 2, Pitch: [2, 0, 0] as Vec3, Stride: [0, 3, 0] as Vec3,
      Offset: [.1, 0, 0] as Vec3, Stretch: [0, 0, .2] as Vec3, Grain: 1, Chance: .5 };
    const request = { group: "Varied Array", values, geometry: { Part: part, Alternate: alternate } };
    const { document, glb } = await output(await run(request), "Mesh");
    const faces = triangles(document);
    assert.equal(faces.length, 2 * count * 12);
    assert.equal(closed(faces), true);
    for (let row = 0; row < 2; row++) for (let col = 0; col < count; col++) {
      const cell = row * 64 + col;
      const stone = seeded(71, 9, cell) < .5;
      const vertices: Vec3[] = [], uv: number[][] = [];
      for (const primitive of document.getRoot().listMeshes()[0]!.listPrimitives()) {
        for (const i of primitive.getIndices()!.getArray()!) {
          const point = primitive.getAttribute("POSITION")!.getElement(i, [0, 0, 0]) as Vec3;
          if (Math.abs(point[0] - 2 * col) > .5 || Math.abs(point[2] + 3 * row) > .5) continue;
          assert.equal(primitive.getMaterial()!.getName(), stone ? "stone" : "oak");
          vertices.push(point);
          uv.push(primitive.getAttribute("TEXCOORD_0")!.getElement(i, [0, 0]));
        }
      }
      assert.equal(vertices.length, 36);
      const { min, max } = bounds(vertices);
      near(min[0], col * 2 - .25 + seeded(71, 0, cell, -.1, .1), 1e-6, "seeded offset");
      near(min[1], 0, 1e-6, "the foot stays seated");
      near(max[1], (stone ? .6 : 1) * (1 + seeded(71, 8, cell, -.2, .2)), 1e-6, "local height");
      for (const axis of [0, 1]) {
        const coords = uv.map((v) => v[axis]!);
        near(Math.min(...coords), (axis ? -1 : 1) * seeded(71, 10 + axis, cell), 1e-6, "one UV shift per cell");
        near(Math.max(...coords) - Math.min(...coords), 1, 1e-6, "unchanged texture scale");
      }
    }
    if (count === 2) assert.deepEqual((await output(await run(request, { replay: true }), "Mesh")).glb, glb);
  }
  const plain = await output(await run({ group: "Varied Array", geometry: { Part: part }, values: { Chance: 1 } }), "Mesh");
  const regular = await output(await run({ group: "Repeat Part", geometry: { Part: part } }), "Mesh");
  assert.deepEqual(triangles(plain.document), triangles(regular.document));
  assert.deepEqual(uvSpan(plain.document), uvSpan(regular.document));
});

test("Chamfered Stock softens exposed edges without changing size or losing UVs", { skip, timeout: TIMEOUT }, async () => {
  const cut = async (size: Vec3, bevel?: number) => {
    const values = { Size: size, ...(bevel === undefined ? {} : { Bevel: bevel }) };
    const group = bevel === undefined ? "Cut Stock" : "Chamfered Stock";
    return output(await run({ group, values }), "Mesh");
  };
  for (const size of [[1, .6, .35], [.12, .09, 2]] as Vec3[]) {
    const sharp = triangles((await cut(size)).document);
    assert.equal(sharp.length, 12);
    const dressed = await cut(size, .02);
    const faces = triangles(dressed.document);
    assert.ok(closed(faces) && faces.length > sharp.length);
    assert.deepEqual(bounds(faces.flat()), bounds(sharp.flat()));
    assert.ok(volume(faces) > .9 * volume(sharp) && volume(faces) < volume(sharp));
    assert.ok(uvSpan(dressed.document).u > 0);
  }
});

test("clean up", { skip, timeout: TIMEOUT }, async () => {
  if (workPromise) await rm(await workPromise, { recursive: true, force: true });
});
