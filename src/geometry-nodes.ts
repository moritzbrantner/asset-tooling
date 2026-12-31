// Geometry Nodes groups as pinned, replayable producer steps (Decision 5.1.i1101, asset-tooling#1101,
// docs/geometry-nodes.md). The reviewed library is adapters/blender/geometry_nodes/, the only source of groups: its
// core (helpers and building blocks) and one module per family (Decision 5.1.i1122, asset-tooling#1122). A group's
// identity is the digest of the core and its own family, so editing one family leaves the others' cached runs valid.
// `listGeometryNodeGroups` reads every group's interface from Blender; `runGeometryNodeGroup` runs one group with input
// values and input geometry and writes each output's GLB and sidecar with a receipt.
//
// Both run adapters/blender/geometry_nodes.py through external.blender.script@1 and `generateAsset`, so they get the
// existing pinned-Blender check (the declared `blenderVersion` must be the configured Blender's, Decision 5.1.8), the
// generation cache (an unchanged request reuses a blob verified by its SHA-256; a tampered blob fails closed) and a
// warm Blender when the caller wraps its steps in `withWarmGeometryNodes` (or its process installed one). The request's
// own identity (library digest, group, values, input geometry digests, Blender version, runner and interchange digests)
// is the cache key the receipt names.
import { worldInputs, worldSourceNames, worldSources } from "./world-sources.js";
import { CHECK_LEVELS, levelsCheck, meshOperations, meshOperationScans } from "./mesh-operations.js";
export { carriedMeshes } from "./mesh-operations.js";
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { blenderScriptSpec, type BlenderSpecInput } from "./blender-script-spec.js";
import { blenderExecutable } from "./blender-script-backend.js";
import { withWarmBlender, type WarmSessionOptions } from "./blender-warm.js";
import { configuredBlenderVersion } from "./blender-recipe-source.js";
import { canonicalJson, stablePrettyJson } from "./canonical.js";
import { sha256Bytes } from "./hash.js";

type GeneratedAsset = {
  receipt: { observations?: unknown; environment: { components: Array<Record<string, unknown>> }; spec: { sha256: string }; output: { sha256: string } };
  receiptPath: string;
  cache: { status: "hit" | "miss"; key: string; outputSha256: string };
};
// core.ts is untyped; load it through the same dynamic seam src/blender-script-backend.ts uses for process-adapter.
const { generateAsset, GENERATION_CACHE_DIRECTORY_ENV }: {
  generateAsset: (specPath: string, options?: { cacheDirectory?: string }) => Promise<GeneratedAsset>;
  GENERATION_CACHE_DIRECTORY_ENV: string;
} = await import(new URL("./core.js", import.meta.url).href);

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
/**
 * The reviewed library, the only source of groups (Decision 5.1.i1101): a directory holding `core.py` and one module
 * per family (Decision 5.1.i1122). Every `.py` there but `core.py` is a family, named by its file's stem.
 */
export const GEOMETRY_NODES_LIBRARY_PATH = "adapters/blender/geometry_nodes";
export const GEOMETRY_NODES_CORE_FILE = "core.py";
/** Writes the library as a .blend to inspect (scripts/geometry-nodes.ts library --blend). */
export const GEOMETRY_NODES_BLEND_SCRIPT_PATH = "adapters/blender/geometry_nodes_blend.py";
export const GEOMETRY_NODES_RUNNER_PATH = "adapters/blender/geometry_nodes.py";
export const GEOMETRY_NODES_INTERCHANGE_PATH = "adapters/blender/geometry_nodes_interchange.py";
export const GEOMETRY_NODES_LISTING_SCHEMA = "geometry-nodes-library-v1";
/** v2: the identity names the group's family, and its library digest is the group's own (asset-tooling#1122). */
export const GEOMETRY_NODES_RUN_SCHEMA = "geometry-nodes-run-v2";
/** A group of the core's building blocks: they run only inside other groups. */
export const GEOMETRY_NODES_CORE_FAMILY = "core";
export const GEOMETRY_NODES_RECEIPT_SCHEMA = "geometry-nodes-receipt-v1";
export const GEOMETRY_NODES_BUNDLE_SCHEMA = "geometry-nodes-run-bundle-v1";
/** The sidecar every output is written in: v2 adds each curve's evaluated polyline (asset-tooling#1106). */
export const GEOMETRY_SIDECAR_SCHEMA = "geometry-nodes-sidecar-v2";
/** The sidecars an input may carry and parseGeometrySidecar accepts. */
export const GEOMETRY_SIDECAR_SCHEMAS = ["geometry-nodes-sidecar-v1", GEOMETRY_SIDECAR_SCHEMA] as const;
/**
 * The geometry kind a geometry socket takes or gives (asset-tooling#1106): one component (`mesh`, `curve`, `points`
 * for a point cloud, `instances`) or `any`. Inputs never declare `instances`: an input's instances arrive realized.
 * `material` is the kind of a MATERIAL socket and of no geometry socket (asset-tooling#1309): `any` does not take it.
 */
export const GEOMETRY_KINDS = ["mesh", "curve", "points", "instances", "any", "material"] as const;
/** The socket types a step can supply: geometry, a material and single values. Anything else is rejected, naming the socket. */
export const GEOMETRY_NODE_VALUE_TYPES = ["FLOAT", "INT", "BOOLEAN", "VECTOR", "RGBA", "STRING"] as const;
export const GEOMETRY_NODE_SOCKET_TYPES = ["GEOMETRY", "MATERIAL", ...GEOMETRY_NODE_VALUE_TYPES] as const;
/** Blender attribute types the interchange carries, with their component counts. */
export const GEOMETRY_ATTRIBUTE_TYPES = {
  FLOAT: 1, INT: 1, INT8: 1, BOOLEAN: 1, FLOAT2: 2, INT16_2D: 2, INT32_2D: 2, FLOAT_VECTOR: 3, FLOAT_COLOR: 4,
  BYTE_COLOR: 4, QUATERNION: 4, FLOAT4X4: 16,
} as const;
export const GEOMETRY_CURVE_TYPES = ["CATMULL_ROM", "POLY", "BEZIER", "NURBS"] as const;
const INTEGER_ATTRIBUTES = new Set(["INT", "INT8", "INT16_2D", "INT32_2D"]);
const SHA256 = /^[0-9a-f]{64}$/;
const BLENDER_VERSION = /^[0-9]+\.[0-9]+\.[0-9]+$/;

export type GeometryNodeSocketType = (typeof GEOMETRY_NODE_SOCKET_TYPES)[number];
export type GeometryNodeValue = number | boolean | string | number[];
export type GeometryAttributeType = keyof typeof GEOMETRY_ATTRIBUTE_TYPES;
export type GeometryCurveType = (typeof GEOMETRY_CURVE_TYPES)[number];
export type GeometryKind = (typeof GEOMETRY_KINDS)[number];
export type FileFingerprint = { sha256: string; byteLength: number };

/** One socket of a group's interface, read from Blender. `type` is a GeometryNodeSocketType when `supported`. */
export interface GeometryNodeSocket {
  name: string;
  identifier: string;
  type: string;
  /** The reviewed geometry kind of a GEOMETRY socket, `material` for a MATERIAL one; null for a value socket (and for an unsupported one). */
  geometryKind: GeometryKind | null;
  description: string;
  default: GeometryNodeValue | null;
  min: number | null;
  max: number | null;
  subtype: string | null;
  supported: boolean;
}

export interface GeometryNodeGroup {
  name: string;
  description: string;
  inputs: GeometryNodeSocket[];
  outputs: GeometryNodeSocket[];
  /** False when any socket is unsupported, and for every block; `diagnostics` then names why and it cannot run. */
  supported: boolean;
  diagnostics: string[];
  /** The library module that builds it: a family's name, or `core` for a building block (asset-tooling#1122). */
  family: string;
  /** `group`: a step for the palette; `block`: a building block used inside groups, never run (Studio may hide it). */
  role: "group" | "block";
  /** Its identity: the SHA-256 over the core's and its own family module's digests. Runs and cache keys use it. */
  digest: string;
}

export interface GeometryNodeLibraryListing {
  schema: typeof GEOMETRY_NODES_LISTING_SCHEMA;
  /** `sha256` is the whole library's digest (the core and every family); each group carries its own `digest`. */
  library: { id: string; version: number; path: string; sha256: string };
  blenderVersion: string;
  groups: GeometryNodeGroup[];
}

/** An input geometry: a GLB and, for point clouds and curves, its sidecar. */
export interface GeometryInput { glb: string; sidecar?: string }

export interface GeometryNodesRequest {
  schemaVersion: 1;
  /** A group name from listGeometryNodeGroups(). */
  group: string;
  /** Values by input socket name; an omitted input takes its default. */
  values?: Record<string, GeometryNodeValue>;
  /** Geometry and materials by input socket name, as an earlier step wrote them. An omitted or null geometry input is
   * empty geometry; a material input must be given. */
  geometry?: Record<string, GeometryInput | null>;
  /** The Blender release this run must use; fails closed when the configured Blender differs. */
  blenderVersion?: string;
}

export interface GeometryNodesOptions {
  /** The generation-cache directory (absolute); default ASSET_TOOLING_GENERATION_CACHE_DIR or `.asset-tooling/cache`. */
  cacheDirectory?: string;
}

export interface GeometryNodesRunOptions extends GeometryNodesOptions {
  /** Where the outputs and the receipt are written (absolute). */
  outputDirectory: string;
  /** Relative geometry paths resolve against this absolute directory; without it they are rejected. */
  baseDirectory?: string;
  /** Replay Blender instead of reading the cache (a fresh, discarded cache): the cache-independent check. */
  replay?: boolean;
}

/** The request's identity: what the cache key hashes and the receipt records. */
export interface GeometryNodesIdentity {
  schema: typeof GEOMETRY_NODES_RUN_SCHEMA;
  /** `sha256` is the group's digest (its family's and the core's), not the whole library's. */
  library: { id: string; version: number; family: string; sha256: string };
  runner: { sha256: string };
  interchange: { sha256: string };
  group: string;
  values: Record<string, GeometryNodeValue>;
  geometry: Record<string, { glb: FileFingerprint; sidecar: FileFingerprint | null } | null>;
  blenderVersion: string;
}

export interface GeometryOutputSummary {
  mesh: { points: number; faces: number; triangles: number } | null;
  instances: { count: number } | null;
  pointCloud: { count: number } | null;
  curves: { count: number; points: number } | null;
}

export interface GeometryNodesOutputFile extends FileFingerprint { path: string }

export interface GeometryNodesRunResult {
  group: string;
  cacheKey: string;
  cache: "hit" | "miss";
  blenderVersion: string;
  outputs: Record<string, { glb: GeometryNodesOutputFile; sidecar: GeometryNodesOutputFile; summary: GeometryOutputSummary }>;
  receipt: GeometryNodesOutputFile;
  generationReceipt: GeometryNodesOutputFile;
}

// ---------------------------------------------------------------------------------------------------------------
// Shapes

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function object(value: unknown, at: string): Json {
  if (!isObject(value)) throw new Error(`${at} must be an object`);
  return value;
}

function keys(value: Json, required: readonly string[], optional: readonly string[], at: string) {
  for (const key of Object.keys(value)) if (!required.includes(key) && !optional.includes(key)) throw new Error(`${at} has unknown field '${key}'`);
  for (const key of required) if (!(key in value)) throw new Error(`${at}.${key} is required`);
}

function string(value: unknown, at: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`${at} must be a non-empty string`);
  return value;
}

function count(value: unknown, at: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error(`${at} must be a non-negative integer`);
  return value;
}

function fingerprint(value: unknown, at: string): FileFingerprint {
  const entry = object(value, at);
  keys(entry, ["sha256", "byteLength"], [], at);
  if (typeof entry.sha256 !== "string" || !SHA256.test(entry.sha256)) throw new Error(`${at}.sha256 must be a SHA-256`);
  return { sha256: entry.sha256, byteLength: count(entry.byteLength, `${at}.byteLength`) };
}

function isValue(value: unknown): value is GeometryNodeValue {
  return typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value)) ||
    (Array.isArray(value) && value.every((v) => typeof v === "number" && Number.isFinite(v)));
}

/** Check a request's shape (no Blender, no files): the CLI's request file and the API's argument. */
export function parseGeometryNodesRequest(value: unknown): GeometryNodesRequest {
  const request = object(value, "request");
  keys(request, ["schemaVersion", "group"], ["values", "geometry", "blenderVersion"], "request");
  if (request.schemaVersion !== 1) throw new Error("request.schemaVersion must be 1");
  const parsed: GeometryNodesRequest = { schemaVersion: 1, group: string(request.group, "request.group") };
  if (request.values !== undefined) {
    const values = object(request.values, "request.values");
    for (const [name, entry] of Object.entries(values)) {
      if (!isValue(entry)) throw new Error(`request.values['${name}'] must be a finite number, boolean, string or list of numbers`);
    }
    parsed.values = values as Record<string, GeometryNodeValue>;
  }
  if (request.geometry !== undefined) {
    const geometry = object(request.geometry, "request.geometry");
    const result: Record<string, GeometryInput | null> = {};
    for (const [name, entry] of Object.entries(geometry)) {
      const at = `request.geometry['${name}']`;
      if (entry === null) { result[name] = null; continue; }
      const files = object(entry, at);
      keys(files, ["glb"], ["sidecar"], at);
      result[name] = { glb: string(files.glb, `${at}.glb`), ...(files.sidecar === undefined ? {} : { sidecar: string(files.sidecar, `${at}.sidecar`) }) };
    }
    parsed.geometry = result;
  }
  if (request.blenderVersion !== undefined) {
    if (typeof request.blenderVersion !== "string" || !BLENDER_VERSION.test(request.blenderVersion)) {
      throw new Error("request.blenderVersion must be an exact MAJOR.MINOR.PATCH Blender release");
    }
    parsed.blenderVersion = request.blenderVersion;
  }
  return parsed;
}

function checkValue(group: string, socket: GeometryNodeSocket, value: unknown): GeometryNodeValue {
  const at = `${group}: input '${socket.name}'`;
  const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  const bounded = (v: number) => {
    if ((socket.min !== null && v < socket.min) || (socket.max !== null && v > socket.max)) {
      throw new Error(`${at} is ${v}, outside ${socket.min}..${socket.max}`);
    }
    return v;
  };
  switch (socket.type) {
    case "FLOAT":
      if (!finite(value)) throw new Error(`${at} must be a finite number`);
      return bounded(value as number);
    case "INT":
      if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new Error(`${at} must be an integer`);
      return bounded(value);
    case "BOOLEAN":
      if (typeof value !== "boolean") throw new Error(`${at} must be true or false`);
      return value;
    case "VECTOR":
    case "RGBA": {
      const size = Array.isArray(socket.default) ? socket.default.length : socket.type === "RGBA" ? 4 : 3;
      if (!Array.isArray(value) || value.length !== size || !value.every(finite)) throw new Error(`${at} must be ${size} finite numbers`);
      return socket.type === "VECTOR" ? value.map((v) => bounded(v as number)) : [...(value as number[])];
    }
    case "STRING":
      if (typeof value !== "string") throw new Error(`${at} must be a string`);
      return value;
    default:
      throw new Error(`${at} has unsupported type ${socket.type}`);
  }
}

/**
 * Check a request against its group's interface: the group must be supported (an unsupported socket is rejected with
 * the diagnostic naming it), every value names a value input of the right type within its limits, every geometry names
 * a geometry or material input, and every material input is given. Returns every value input's value (defaults filled, in
 * interface order) and the geometry and material inputs.
 */
export function normalizeGeometryNodeValues(group: GeometryNodeGroup, request: GeometryNodesRequest) {
  if (!group.supported) {
    throw new Error(`the group '${group.name}' cannot run: ${group.diagnostics.join("; ") || "it has unsupported sockets"}`);
  }
  for (const socket of [...group.inputs, ...group.outputs]) {
    if (!socket.supported || !(GEOMETRY_NODE_SOCKET_TYPES as readonly string[]).includes(socket.type)) {
      throw new Error(`the group '${group.name}' cannot run: socket '${socket.name}' has unsupported type ${socket.type}`);
    }
    if (socket.type === "GEOMETRY" && (socket.geometryKind === "material" || !(GEOMETRY_KINDS as readonly unknown[]).includes(socket.geometryKind))) {
      throw new Error(`the group '${group.name}' cannot run: geometry socket '${socket.name}' declares no geometry kind`);
    }
  }
  const connected = (socket: GeometryNodeSocket) => socket.type === "GEOMETRY" || socket.type === "MATERIAL";
  const inputs = new Map(group.inputs.map((socket) => [socket.name, socket]));
  for (const name of Object.keys(request.values ?? {})) {
    const socket = inputs.get(name);
    if (!socket) throw new Error(`${group.name}: has no input socket named '${name}'`);
    if (connected(socket)) throw new Error(`${group.name}: input '${name}' is ${socket.type === "MATERIAL" ? "a material" : "geometry"}; pass it under geometry, not values`);
  }
  for (const name of Object.keys(request.geometry ?? {})) {
    const socket = inputs.get(name);
    if (!socket) throw new Error(`${group.name}: has no input socket named '${name}'`);
    if (!connected(socket)) throw new Error(`${group.name}: input '${name}' is ${socket.type}, not geometry`);
  }
  const values: Record<string, GeometryNodeValue> = {};
  const geometry: string[] = [];
  for (const socket of group.inputs) {
    if (socket.type === "MATERIAL" && !request.geometry?.[socket.name]) {
      throw new Error(`${group.name}: material '${socket.name}' is not bound; connect the output of a material group, such as Stone Material, to it`);
    }
    if (connected(socket)) { geometry.push(socket.name); continue; }
    const given = request.values?.[socket.name];
    values[socket.name] = checkValue(group.name, socket, given === undefined ? socket.default : given);
  }
  return { values, geometry };
}

/** The identity of one run. Every field is part of the cache key. */
export function geometryNodesIdentity(identity: Omit<GeometryNodesIdentity, "schema">): GeometryNodesIdentity {
  if (!BLENDER_VERSION.test(identity.blenderVersion)) throw new Error("blenderVersion must be an exact MAJOR.MINOR.PATCH Blender release");
  for (const digest of [identity.library.sha256, identity.runner.sha256, identity.interchange.sha256]) {
    if (!SHA256.test(digest)) throw new Error("library, runner and interchange digests must be SHA-256");
  }
  return { schema: GEOMETRY_NODES_RUN_SCHEMA, ...identity };
}

/** The cache key a receipt records: the SHA-256 of the identity's canonical JSON. */
export function geometryNodesCacheKey(identity: GeometryNodesIdentity): string {
  return sha256Bytes(canonicalJson(identity));
}

// ---------------------------------------------------------------------------------------------------------------
// Geometry kinds (asset-tooling#1106)

/**
 * What an input geometry holds, as a group input receives it: its mesh (the GLB's triangles, instances realized), its
 * point cloud and its curves (from the sidecar), or the one material of a material output. Null where the component is
 * absent or empty.
 */
export interface GeometryInputContent {
  material: { group: string } | null;
  mesh: { triangles: number; instances: number } | null;
  points: { count: number } | null;
  curve: { count: number; points: number } | null;
}

function glbJson(glb: Uint8Array, at: string): Json {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (glb.length < 12 || view.getUint32(0, true) !== 0x46546c67) throw new Error(`${at} is not a GLB`);
  for (let offset = 12; offset + 8 <= glb.length;) {
    const length = view.getUint32(offset, true);
    if (view.getUint32(offset + 4, true) === 0x4e4f534a) {
      try {
        return object(JSON.parse(new TextDecoder().decode(glb.subarray(offset + 8, offset + 8 + length))), at);
      } catch (error) {
        throw new Error(`${at} has an invalid JSON chunk: ${(error as Error).message}`);
      }
    }
    offset += 8 + length;
  }
  throw new Error(`${at} has no JSON chunk`);
}

/** What a GLB says of a material made by a shader-node group (asset-tooling#1309): glTF cannot hold the nodes, so the
 * material carries the group and its values, and a bake rebuilds them. `digest` is the group's when it was made. */
export interface GeometryMaterialRecord { group: string; family: string; digest: string; values: Record<string, GeometryNodeValue> }

/** The shader-node materials of a GLB. */
export function geometryMaterials(glb: Uint8Array, at = "geometry"): GeometryMaterialRecord[] {
  const { materials } = glbJson(glb, at);
  return (Array.isArray(materials) ? materials : []).flatMap((material) => {
    const extras = isObject(material) && isObject(material.extras) ? material.extras.assetTooling : undefined;
    if (!isObject(extras) || extras.shaderGroup === undefined) return [];
    const where = `${at} material '${String((material as Json).name)}'`, record = object(extras.shaderGroup, where);
    keys(record, ["group", "family", "digest", "values"], [], where);
    const values = object(record.values, `${where}.values`);
    if (!Object.values(values).every(isValue)) throw new Error(`${where}.values must hold numbers, booleans, strings or lists of numbers`);
    return [{
      group: string(record.group, `${where}.group`), family: string(record.family, `${where}.family`),
      digest: string(record.digest, `${where}.digest`), values: values as Record<string, GeometryNodeValue>,
    }];
  });
}

/**
 * The content of an input geometry: the GLB's default scene walked as the interchange reads it (every mesh node, with
 * EXT_mesh_gpu_instancing instances realized) and the sidecar's point cloud and curves.
 */
export function geometryInputContent(glb: Uint8Array, sidecar: GeometrySidecar | null, at = "geometry"): GeometryInputContent {
  const document = glbJson(glb, at);
  const list = (key: string) => (Array.isArray(document[key]) ? document[key] as Json[] : []);
  const accessors = list("accessors"), meshes = list("meshes"), nodes = list("nodes"), scenes = list("scenes");
  const elements = (index: unknown) => (typeof index === "number" && isObject(accessors[index]) && typeof accessors[index]!.count === "number" ? accessors[index]!.count as number : 0);
  const trianglesOf = (mesh: Json | undefined) => (Array.isArray(mesh?.primitives) ? mesh.primitives as Json[] : []).reduce((sum, primitive) => {
    const attributes = isObject(primitive.attributes) ? primitive.attributes : {};
    return sum + Math.floor((primitive.indices === undefined ? elements(attributes.POSITION) : elements(primitive.indices)) / 3);
  }, 0);
  let triangles = 0, instances = 0;
  const seen = new Set<number>();
  const visit = (index: unknown) => {
    if (typeof index !== "number" || seen.has(index) || !isObject(nodes[index])) return;
    seen.add(index);
    const node = nodes[index]!;
    if (typeof node.mesh === "number") {
      const instancing = isObject(node.extensions) && isObject(node.extensions.EXT_mesh_gpu_instancing) ? node.extensions.EXT_mesh_gpu_instancing : null;
      let copies = 1;
      if (instancing) {
        const attributes = isObject(instancing.attributes) ? instancing.attributes : {};
        copies = elements(["TRANSLATION", "ROTATION", "SCALE"].map((name) => attributes[name]).find((accessor) => accessor !== undefined));
        instances += copies;
      }
      triangles += trianglesOf(meshes[node.mesh]) * copies;
    }
    for (const child of Array.isArray(node.children) ? node.children : []) visit(child);
  };
  const scene = scenes[typeof document.scene === "number" ? document.scene : 0];
  for (const root of Array.isArray(scene?.nodes) ? scene.nodes : []) visit(root);
  // A material output holds its material and no mesh; a mesh's own materials are part of the mesh.
  const [material] = meshes.length === 0 ? geometryMaterials(glb, at) : [];
  return {
    material: material ? { group: material.group } : null,
    mesh: triangles > 0 ? { triangles, instances } : null,
    points: sidecar?.pointCloud && sidecar.pointCloud.count > 0 ? { count: sidecar.pointCloud.count } : null,
    curve: sidecar?.curves && sidecar.curves.count > 0 ? { count: sidecar.curves.count, points: sidecar.curves.pointCount } : null,
  };
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** What an input holds, in words: `a mesh (12 triangles)`, `curves (2 curves, 9 points)`, `empty geometry`. */
export function describeGeometryInputContent(content: GeometryInputContent): string {
  const parts = [
    content.material && `a material (${content.material.group})`,
    content.mesh && `a mesh (${plural(content.mesh.triangles, "triangle")}${content.mesh.instances ? `, from ${plural(content.mesh.instances, "instance")} realized` : ""})`,
    content.points && `a point cloud (${plural(content.points.count, "point")})`,
    content.curve && `curves (${plural(content.curve.count, "curve")}, ${plural(content.curve.points, "point")})`,
  ].filter(Boolean);
  return parts.length ? parts.join(" and ") : "empty geometry";
}

/**
 * Reject an input whose content is not its socket's kind. A typed socket takes geometry whose only component is its
 * kind; empty geometry (like an omitted input) is accepted, and so is a mesh made of realized instances for `mesh`.
 * `any` takes every geometry, mixed content included, but no material. A `material` input takes a material alone.
 */
export function checkGeometryInputKind(group: string, socket: Pick<GeometryNodeSocket, "name" | "geometryKind">, content: GeometryInputContent) {
  const kind = socket.geometryKind;
  if (!(GEOMETRY_KINDS as readonly unknown[]).includes(kind)) throw new Error(`${group}: geometry '${socket.name}' declares no geometry kind`);
  if (kind === "material") {
    if (content.material) return;
    throw new Error(`${group}: input '${socket.name}' expects a material, but received ${describeGeometryInputContent(content)}`);
  }
  const foreign = (["material", "mesh", "points", "curve"] as const).filter((component) => content[component] !== null && component !== kind);
  if (foreign.length === 0 || (kind === "any" && !content.material)) return;
  throw new Error(`${group}: geometry '${socket.name}' expects ${kind} geometry, but received ${describeGeometryInputContent(content)}`);
}

/**
 * Reject a mesh with an object-space normal map as a group's input. The map holds directions in the baked mesh's own
 * frame, so a group that turns, bends or instances the mesh would light it wrongly without an error: bake last.
 */
export function checkNoObjectSpaceNormals(group: string, socket: string, glb: Uint8Array) {
  const { materials } = glbJson(glb, `geometry '${socket}'`);
  const baked = (Array.isArray(materials) ? materials as Json[] : [])
    .find((material) => material.normalTexture !== undefined && isObject(material.extras) && material.extras.normalMapSpace === "object");
  if (baked) throw new Error(`${group}: geometry '${socket}' is baked (material '${String(baked.name)}' has an object-space normal map); bake after the groups, not before them`);
}

/**
 * Reject an output whose content is not its socket's declared kind (the producer's guarantee to the next step), before
 * anything is written. Empty output is accepted.
 */
export function checkGeometryOutputKind(group: string, socket: Pick<GeometryNodeSocket, "name" | "geometryKind">, sidecar: GeometrySidecar) {
  const kind = socket.geometryKind;
  if (kind === "any") return;
  const components = { mesh: sidecar.mesh, instances: sidecar.instances, points: sidecar.pointCloud, curve: sidecar.curves };
  const foreign = Object.entries(components).filter(([component, value]) => value !== null && component !== kind).map(([component]) => component);
  if (foreign.length) throw new Error(`${group}: output '${socket.name}' declares ${kind} geometry but holds ${foreign.join(" and ")}`);
}

/**
 * Whether an output of kind `output` may feed an input of kind `input`, judged from the listing alone (port typing):
 * equal kinds, an `any` input, instances into a mesh input (an input realizes them), and an `any` output (its content
 * is checked when the step runs). A `material` feeds a `material` and nothing else, `any` included.
 */
export function geometryKindAccepts(input: GeometryKind, output: GeometryKind): boolean {
  if (input === "material" || output === "material") return input === output;
  return input === "any" || output === "any" || input === output || (input === "mesh" && output === "instances");
}

/**
 * Refuse shader-node materials this library would not bake as they were made: from a group it does not have, from another
 * version of the group, or with values the group does not take.
 */
export function checkGeometryMaterials(socket: string, materials: GeometryMaterialRecord[], groups: GeometryNodeGroup[]) {
  for (const { group: name, family, digest, values } of materials) {
    const at = `geometry '${socket}': the material ${name}`;
    const group = groups.find((candidate) => candidate.name === name && candidate.outputs.some((output) => output.type === "MATERIAL"));
    if (!group || group.family !== family) throw new Error(`${at} is not a material group of this library`);
    if (group.digest !== digest) throw new Error(`${at} was made by another version of the library; run its group and the steps after it again`);
    normalizeGeometryNodeValues(group, { schemaVersion: 1, group: name, values });
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Sidecar

export interface GeometrySidecarAttribute { name: string; domain: string; type: GeometryAttributeType; data: Array<number | boolean> }
export interface GeometrySidecarAttributeInfo { name: string; semantic: string; domain: string; type: GeometryAttributeType }
/** Every curve's polyline as Blender evaluates it (v2): curve i owns evaluated points offsets[i] … offsets[i + 1] − 1. */
export interface GeometryEvaluatedCurves { pointCount: number; offsets: number[]; positions: number[] }
export interface GeometrySidecar {
  schema: (typeof GEOMETRY_SIDECAR_SCHEMAS)[number];
  socket: string;
  frame: "gltf";
  glb: FileFingerprint;
  mesh: { points: number; faces: number; triangles: number; materials: Array<string | null>; uvMaps: string[]; attributes: GeometrySidecarAttributeInfo[] } | null;
  instances: { count: number; references: Array<{ reference: number; count: number }>; attributes: GeometrySidecarAttributeInfo[] } | null;
  pointCloud: { count: number; positions: number[]; attributes: GeometrySidecarAttribute[] } | null;
  curves: {
    count: number; pointCount: number; offsets: number[]; types: GeometryCurveType[]; cyclic: boolean[];
    resolution: number[]; positions: number[]; pointAttributes: GeometrySidecarAttribute[]; curveAttributes: GeometrySidecarAttribute[];
    /** Present in v2, absent in v1. */
    evaluated?: GeometryEvaluatedCurves;
  } | null;
}

function attributeType(value: unknown, at: string): GeometryAttributeType {
  if (typeof value !== "string" || !(value in GEOMETRY_ATTRIBUTE_TYPES)) throw new Error(`${at} must be one of ${Object.keys(GEOMETRY_ATTRIBUTE_TYPES).join(", ")}`);
  return value as GeometryAttributeType;
}

function numbers(value: unknown, length: number, at: string): number[] {
  if (!Array.isArray(value) || value.length !== length || !value.every((v) => typeof v === "number" && Number.isFinite(v))) {
    throw new Error(`${at} must be ${length} finite numbers`);
  }
  return value as number[];
}

function attributeInfo(value: unknown, domains: readonly string[], at: string): GeometrySidecarAttributeInfo[] {
  if (!Array.isArray(value)) throw new Error(`${at} must be a list`);
  return value.map((entry, index) => {
    const info = object(entry, `${at}[${index}]`);
    keys(info, ["name", "semantic", "domain", "type"], [], `${at}[${index}]`);
    const name = string(info.name, `${at}[${index}].name`);
    if (info.semantic !== `_${name}`) throw new Error(`${at}[${index}].semantic must be '_${name}'`);
    if (!domains.includes(info.domain as string)) throw new Error(`${at}[${index}].domain must be one of ${domains.join(", ")}`);
    return { name, semantic: info.semantic, domain: info.domain as string, type: attributeType(info.type, `${at}[${index}].type`) };
  });
}

function attributeData(value: unknown, domain: string, elements: number, at: string): GeometrySidecarAttribute[] {
  if (!Array.isArray(value)) throw new Error(`${at} must be a list`);
  const seen = new Set<string>();
  return value.map((entry, index) => {
    const where = `${at}[${index}]`;
    const attribute = object(entry, where);
    keys(attribute, ["name", "domain", "type", "data"], [], where);
    const name = string(attribute.name, `${where}.name`);
    if (seen.has(name)) throw new Error(`${where}.name '${name}' repeats`);
    seen.add(name);
    if (attribute.domain !== domain) throw new Error(`${where}.domain must be ${domain}`);
    const type = attributeType(attribute.type, `${where}.type`);
    const length = elements * GEOMETRY_ATTRIBUTE_TYPES[type];
    const data = attribute.data;
    if (!Array.isArray(data) || data.length !== length) throw new Error(`${where}.data must hold ${length} values`);
    const valid = type === "BOOLEAN" ? data.every((v) => typeof v === "boolean")
      : INTEGER_ATTRIBUTES.has(type) ? data.every((v) => typeof v === "number" && Number.isSafeInteger(v))
        : data.every((v) => typeof v === "number" && Number.isFinite(v));
    if (!valid) throw new Error(`${where}.data must hold ${type} values`);
    return { name, domain, type, data: data as Array<number | boolean> };
  });
}

function offsetsOf(value: unknown, curves: number, total: number, strict: boolean, at: string): number[] {
  const offsets = numbers(value, curves + 1, at);
  if (offsets[0] !== 0 || offsets[curves] !== total || offsets.some((v, i) => !Number.isSafeInteger(v) || (i > 0 && (strict ? v <= offsets[i - 1]! : v < offsets[i - 1]!)))) {
    throw new Error(strict ? `${at} must rise strictly from 0 to pointCount: every curve has at least one point` : `${at} must rise from 0 to pointCount`);
  }
  return offsets;
}

/**
 * Validate a sidecar and its topology: geometry-nodes-sidecar-v2 (schemas/geometry-nodes-sidecar-v2.schema.json), which
 * every output is written in, or v1, which an input may still carry. v2's curves carry `evaluated`; v1's do not.
 */
export function parseGeometrySidecar(value: unknown, at = "sidecar"): GeometrySidecar {
  const sidecar = object(value, at);
  keys(sidecar, ["schema", "socket", "frame", "glb", "mesh", "instances", "pointCloud", "curves"], [], at);
  if (!(GEOMETRY_SIDECAR_SCHEMAS as readonly unknown[]).includes(sidecar.schema)) throw new Error(`${at}.schema must be ${GEOMETRY_SIDECAR_SCHEMAS.join(" or ")}`);
  const schema = sidecar.schema as GeometrySidecar["schema"];
  if (sidecar.frame !== "gltf") throw new Error(`${at}.frame must be gltf`);
  const result: GeometrySidecar = {
    schema, socket: string(sidecar.socket, `${at}.socket`), frame: "gltf",
    glb: fingerprint(sidecar.glb, `${at}.glb`), mesh: null, instances: null, pointCloud: null, curves: null,
  };
  if (sidecar.mesh !== null) {
    const mesh = object(sidecar.mesh, `${at}.mesh`);
    keys(mesh, ["points", "faces", "triangles", "materials", "uvMaps", "attributes"], [], `${at}.mesh`);
    if (!Array.isArray(mesh.materials) || !mesh.materials.every((m) => m === null || typeof m === "string")) throw new Error(`${at}.mesh.materials must list names or null`);
    if (!Array.isArray(mesh.uvMaps) || !mesh.uvMaps.every((m) => typeof m === "string")) throw new Error(`${at}.mesh.uvMaps must list names`);
    result.mesh = {
      points: count(mesh.points, `${at}.mesh.points`), faces: count(mesh.faces, `${at}.mesh.faces`), triangles: count(mesh.triangles, `${at}.mesh.triangles`),
      materials: mesh.materials as Array<string | null>, uvMaps: mesh.uvMaps as string[],
      attributes: attributeInfo(mesh.attributes, ["POINT", "FACE", "CORNER"], `${at}.mesh.attributes`),
    };
  }
  if (sidecar.instances !== null) {
    const instances = object(sidecar.instances, `${at}.instances`);
    keys(instances, ["count", "references", "attributes"], [], `${at}.instances`);
    if (!Array.isArray(instances.references)) throw new Error(`${at}.instances.references must be a list`);
    const references = instances.references.map((entry, index) => {
      const reference = object(entry, `${at}.instances.references[${index}]`);
      keys(reference, ["reference", "count"], [], `${at}.instances.references[${index}]`);
      return { reference: count(reference.reference, `${at}.instances.references[${index}].reference`), count: count(reference.count, `${at}.instances.references[${index}].count`) };
    });
    const total = count(instances.count, `${at}.instances.count`);
    if (references.reduce((sum, r) => sum + r.count, 0) > total) throw new Error(`${at}.instances.references hold more instances than count`);
    result.instances = { count: total, references, attributes: attributeInfo(instances.attributes, ["INSTANCE"], `${at}.instances.attributes`) };
  }
  if (sidecar.pointCloud !== null) {
    const cloud = object(sidecar.pointCloud, `${at}.pointCloud`);
    keys(cloud, ["count", "positions", "attributes"], [], `${at}.pointCloud`);
    const points = count(cloud.count, `${at}.pointCloud.count`);
    result.pointCloud = {
      count: points, positions: numbers(cloud.positions, points * 3, `${at}.pointCloud.positions`),
      attributes: attributeData(cloud.attributes, "POINT", points, `${at}.pointCloud.attributes`),
    };
  }
  if (sidecar.curves !== null) {
    const where = `${at}.curves`;
    const curves = object(sidecar.curves, where);
    const fields = ["count", "pointCount", "offsets", "types", "cyclic", "resolution", "positions", "pointAttributes", "curveAttributes"];
    keys(curves, schema === GEOMETRY_SIDECAR_SCHEMA ? [...fields, "evaluated"] : fields, [], where);
    const curveCount = count(curves.count, `${where}.count`);
    const pointCount = count(curves.pointCount, `${where}.pointCount`);
    const offsets = offsetsOf(curves.offsets, curveCount, pointCount, true, `${where}.offsets`);
    const types = curves.types;
    if (!Array.isArray(types) || types.length !== curveCount || !types.every((t) => (GEOMETRY_CURVE_TYPES as readonly unknown[]).includes(t))) {
      throw new Error(`${where}.types must name ${curveCount} curve types (${GEOMETRY_CURVE_TYPES.join(", ")})`);
    }
    const cyclic = curves.cyclic;
    if (!Array.isArray(cyclic) || cyclic.length !== curveCount || !cyclic.every((c) => typeof c === "boolean")) throw new Error(`${where}.cyclic must be ${curveCount} booleans`);
    const resolution = numbers(curves.resolution, curveCount, `${where}.resolution`);
    if (!resolution.every((r) => Number.isSafeInteger(r) && r >= 1)) throw new Error(`${where}.resolution must be positive integers`);
    result.curves = {
      count: curveCount, pointCount, offsets, types: types as GeometryCurveType[],
      cyclic: cyclic as boolean[], resolution, positions: numbers(curves.positions, pointCount * 3, `${where}.positions`),
      pointAttributes: attributeData(curves.pointAttributes, "POINT", pointCount, `${where}.pointAttributes`),
      curveAttributes: attributeData(curves.curveAttributes, "CURVE", curveCount, `${where}.curveAttributes`),
    };
    if (schema === GEOMETRY_SIDECAR_SCHEMA) {
      const evaluated = object(curves.evaluated, `${where}.evaluated`);
      keys(evaluated, ["pointCount", "offsets", "positions"], [], `${where}.evaluated`);
      const evaluatedCount = count(evaluated.pointCount, `${where}.evaluated.pointCount`);
      result.curves.evaluated = {
        pointCount: evaluatedCount,
        offsets: offsetsOf(evaluated.offsets, curveCount, evaluatedCount, false, `${where}.evaluated.offsets`),
        positions: numbers(evaluated.positions, evaluatedCount * 3, `${where}.evaluated.positions`),
      };
    }
  }
  return result;
}

/** A sidecar's canonical JSON bytes (sorted keys, a final newline). */
export function serializeGeometrySidecar(sidecar: GeometrySidecar): string {
  return `${canonicalJson(parseGeometrySidecar(sidecar))}\n`;
}

// ---------------------------------------------------------------------------------------------------------------
// Blender runs

type Source = { path: string; bytes: Uint8Array; sha256: string };

async function source(relative: string): Promise<Source> {
  const bytes = new Uint8Array(await readFile(path.join(ROOT, relative)));
  return { path: relative, bytes, sha256: sha256Bytes(bytes) };
}

/**
 * The library's digests from its modules' SHA-256 (asset-tooling#1122). `library` covers the core and every family;
 * `families[name]` covers the core and that family only, so it is the identity of every group the family builds;
 * `core` is the building blocks' identity. Each is the SHA-256 of a canonical JSON naming exactly what it covers.
 */
export function geometryNodeDigests(core: string, families: Record<string, string>) {
  for (const digest of [core, ...Object.values(families)]) if (!SHA256.test(digest)) throw new Error("library module digests must be SHA-256");
  const sorted = Object.fromEntries(Object.entries(families).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return {
    library: sha256Bytes(canonicalJson({ core, families: sorted })),
    core: sha256Bytes(canonicalJson({ core, family: GEOMETRY_NODES_CORE_FAMILY })),
    families: Object.fromEntries(Object.entries(sorted).map(([name, sha256]) => [name, sha256Bytes(canonicalJson({ core, family: name, sha256 }))])),
  };
}

/** The family modules' names: every `.py` in the library directory but the core, by file stem, sorted. */
export async function geometryNodeFamilies(directory = path.join(ROOT, GEOMETRY_NODES_LIBRARY_PATH)) {
  const names = (await readdir(directory)).filter((file) => file.endsWith(".py") && file !== GEOMETRY_NODES_CORE_FILE)
    .map((file) => file.slice(0, -3)).sort();
  for (const name of names) {
    if (!/^[a-z][a-z0-9_]*$/.test(name) || name === GEOMETRY_NODES_CORE_FAMILY) throw new Error(`the library module ${name}.py has no valid family name`);
  }
  return names;
}

/** The reviewed library's core and family modules, runner and interchange, with their SHA-256 and the digests. */
export async function geometryNodesSources() {
  const families = await geometryNodeFamilies();
  const [core, runner, interchange, ...modules] = await Promise.all([
    source(`${GEOMETRY_NODES_LIBRARY_PATH}/${GEOMETRY_NODES_CORE_FILE}`), source(GEOMETRY_NODES_RUNNER_PATH), source(GEOMETRY_NODES_INTERCHANGE_PATH),
    ...families.map((name) => source(`${GEOMETRY_NODES_LIBRARY_PATH}/${name}.py`)),
  ]);
  const familySources = Object.fromEntries(families.map((name, index) => [name, modules[index]!]));
  const digests = geometryNodeDigests(core.sha256, Object.fromEntries(families.map((name) => [name, familySources[name]!.sha256])));
  return { core, families: familySources, runner, interchange, digests };
}

/** The files and declared inputs of a Blender job that builds the core and `families`. */
function libraryJob(sources: Awaited<ReturnType<typeof geometryNodesSources>>, families: string[]) {
  const files: Record<string, Uint8Array> = {
    "geometry_nodes.py": sources.runner.bytes, "geometry_nodes_interchange.py": sources.interchange.bytes, "geometry_nodes/core.py": sources.core.bytes,
  };
  const inputs: { script: BlenderSpecInput } & Record<string, BlenderSpecInput> = {
    script: { path: "geometry_nodes.py", sha256: sources.runner.sha256 },
    interchange: { path: "geometry_nodes_interchange.py", sha256: sources.interchange.sha256 },
    core: { path: "geometry_nodes/core.py", sha256: sources.core.sha256 },
  };
  for (const name of families) {
    const module = sources.families[name];
    if (!module) throw new Error(`the library has no family '${name}'`);
    files[`geometry_nodes/${name}.py`] = module.bytes;
    inputs[`family.${name}`] = { path: `geometry_nodes/${name}.py`, sha256: module.sha256 };
  }
  return { files, inputs };
}

async function worldJob(name: string, values: Record<string, GeometryNodeValue>, sources: Awaited<ReturnType<typeof worldSources>>, interchange: Source) {
  const script = { path: "world_sources.py", sha256: sha256Bytes(sources.script) };
  const files: Record<string, Uint8Array> = { [script.path]: sources.script, "geometry_nodes_interchange.py": interchange.bytes };
  const inputs: { script: BlenderSpecInput } & Record<string, BlenderSpecInput> = {
    script, interchange: { path: "geometry_nodes_interchange.py", sha256: interchange.sha256 },
  };
  const dependencies = { ...await worldInputs(name, values, sources.runtime), "seeded.py": sources.seeded };
  for (const [file, bytes] of Object.entries(dependencies)) {
    files[file] = bytes;
    inputs[file] = { path: file, sha256: sha256Bytes(bytes) };
  }
  return { files, inputs };
}

/** The files and declared inputs of a mesh operation's Blender job (src/mesh-operations.ts). */
async function meshJob(sources: Awaited<ReturnType<typeof meshOperations>>, name: string, { interchange, core, families }: Awaited<ReturnType<typeof geometryNodesSources>>, shaderFamilies: string[]) {
  const operation = sources.operations.find(({ group }) => group.name === name)!;
  const { script } = sources;
  const files: Record<string, Uint8Array> = { [script.path]: script.bytes, "geometry_nodes_interchange.py": interchange.bytes };
  const inputs: { script: BlenderSpecInput } & Record<string, BlenderSpecInput> = {
    script: { path: script.path, sha256: script.sha256 },
    interchange: { path: "geometry_nodes_interchange.py", sha256: interchange.sha256 },
  };
  for (const [module, source] of Object.entries({ ...operation.modules, ...await meshOperationScans(operation.scans) })) {
    files[source.path] = source.bytes;
    inputs[module] = { path: source.path, sha256: source.sha256 };
  }
  // The groups behind the input's shader-node materials, for the operation that rebuilds them.
  if (operation.modules.shaderMaterials && shaderFamilies.length) {
    const library = { core, ...Object.fromEntries(shaderFamilies.map((family) => [`family.${family}`, families[family]!])) };
    for (const [input, source] of Object.entries(library)) {
      const file = `geometry_nodes/${path.basename(source.path)}`;
      files[file] = source.bytes;
      inputs[input] = { path: file, sha256: source.sha256 };
    }
  }
  return { files, inputs };
}

function cacheDirectory(options: GeometryNodesOptions) {
  const directory = options.cacheDirectory ?? (process.env[GENERATION_CACHE_DIRECTORY_ENV] || path.join(ROOT, ".asset-tooling", "cache"));
  if (!path.isAbsolute(directory)) throw new Error("cacheDirectory must be an absolute path");
  return directory;
}

/**
 * Run a graph's steps (`listGeometryNodeGroups` and `runGeometryNodeGroup` calls in `body`) on one Blender instead of
 * starting it twice per step, with the cold run's bytes, cache keys and receipts. Each step's first run on this Blender
 * and cache directory also runs cold: one that differs runs cold, and `options.steps` says why. The Blender is gone when
 * the call returns or throws.
 */
export function withWarmGeometryNodes<T>(body: () => Promise<T>, options: GeometryNodesOptions & Omit<WarmSessionOptions, "verdictDirectory"> = {}): Promise<T> {
  const { cacheDirectory: _cache, ...session } = options;
  return withWarmBlender(body, { ...session, verdictDirectory: path.join(cacheDirectory(options), "warm-blender") });
}

/** The Studio palette includes registered mesh sources and mesh operations alongside the editable node groups. */
export async function listGeometryOperations(options: GeometryNodesOptions & { blenderVersion?: string } = {}) {
  const listing = await listGeometryNodeGroups(options);
  const [world, operations] = await Promise.all([worldSources(), meshOperations()]);
  return { ...listing, groups: [...listing.groups, ...world.groups, ...operations.groups] };
}

/** The message a failed Blender run gives: the runner's last diagnostic, without the traceback. */
function blenderError(error: unknown, context: string): Error {
  const message = error instanceof Error ? error.message : String(error);
  const failure = [...message.matchAll(/Blender script runner failed: (.+)/g)].at(-1)?.[1];
  const declared = /Blender \S+ does not match declared blenderVersion \S+/.exec(message)?.[0];
  return new Error(`${context}: ${failure ?? declared ?? message}`, { cause: error });
}

async function runRecipe({ assetId, blenderVersion, arguments: args, files, inputs, cache, output }: {
  assetId: string; blenderVersion: string; arguments: Json; files: Record<string, Uint8Array>;
  inputs: { script: BlenderSpecInput } & Record<string, BlenderSpecInput>; cache: string; output: string;
}) {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "geometry-nodes-"));
  try {
    for (const [file, bytes] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(workspace, file)), { recursive: true });
      await writeFile(path.join(workspace, file), bytes);
    }
    const spec = blenderScriptSpec({ assetId, blenderVersion, arguments: args, inputs, output });
    const specPath = path.join(workspace, "asset.json");
    await writeFile(specPath, `${canonicalJson(spec)}\n`);
    const generated = await generateAsset(specPath, { cacheDirectory: cache });
    const bytes = new Uint8Array(await readFile(path.join(workspace, output)));
    if (sha256Bytes(bytes) !== generated.receipt.output.sha256) throw new Error(`${assetId}: the output differs from its receipt`);
    const receipt = new Uint8Array(await readFile(path.join(workspace, generated.receiptPath)));
    return { bytes, generated, receipt };
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

const listings = new Map<string, Promise<GeometryNodeLibraryListing>>();

function parseListing(value: unknown, digests: ReturnType<typeof geometryNodeDigests>): GeometryNodeLibraryListing {
  const listing = object(value, "listing");
  if (listing.schema !== GEOMETRY_NODES_LISTING_SCHEMA || !Array.isArray(listing.groups)) throw new Error("the runner returned an invalid listing");
  const info = object(listing.library, "listing.library");
  const groups = listing.groups.map((entry, index) => {
    const group = object(entry, `listing.groups[${index}]`) as unknown as GeometryNodeGroup;
    const digest = group.family === GEOMETRY_NODES_CORE_FAMILY ? digests.core : digests.families[group.family];
    if (digest === undefined || (group.role !== "group" && group.role !== "block") || (group.role === "block") !== (group.family === GEOMETRY_NODES_CORE_FAMILY)) {
      throw new Error(`the runner listed '${group.name}' with family ${JSON.stringify(group.family)} and role ${JSON.stringify(group.role)}`);
    }
    return { ...group, digest };
  });
  return {
    schema: GEOMETRY_NODES_LISTING_SCHEMA,
    library: { id: string(info.id, "listing.library.id"), version: count(info.version, "listing.library.version"), path: GEOMETRY_NODES_LIBRARY_PATH, sha256: digests.library },
    blenderVersion: string(listing.blenderVersion, "listing.blenderVersion"),
    groups,
  };
}

/**
 * Every group and building block of the reviewed library with its interface as Blender reports it: socket name,
 * identifier, type, the reviewed geometry kind of a geometry socket (`geometryKind`, asset-tooling#1106), default,
 * limits, subtype and description, whether the group can run (`diagnostics` name each unsupported socket), its family,
 * role and digest (asset-tooling#1122). Cached by the library digest (with the runner's and the Blender version) in
 * this process and in the generation cache.
 */
export async function listGeometryNodeGroups(options: GeometryNodesOptions & { blenderVersion?: string } = {}): Promise<GeometryNodeLibraryListing> {
  const sources = await geometryNodesSources();
  const blenderVersion = options.blenderVersion ?? await configuredBlenderVersion();
  const cache = cacheDirectory(options);
  const key = canonicalJson([sources.digests.library, sources.runner.sha256, sources.interchange.sha256, blenderVersion, blenderExecutable(), cache]);
  let listing = listings.get(key);
  if (!listing) {
    listing = (async () => {
      const families = Object.keys(sources.families);
      try {
        const { bytes } = await runRecipe({
          assetId: "geometry-nodes.interface", blenderVersion, cache, output: "interface.json",
          arguments: { schemaVersion: 1, mode: "interface", families },
          ...libraryJob(sources, families),
        });
        return parseListing(JSON.parse(new TextDecoder().decode(bytes)), sources.digests);
      } catch (error) {
        throw blenderError(error, "listing the Geometry Nodes library");
      }
    })();
    listings.set(key, listing);
    listing.catch(() => listings.delete(key));
  }
  return listing;
}

function slug(name: string) {
  const text = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return text || "output";
}

async function writeIfChanged(file: string, bytes: Uint8Array) {
  const current = await readFile(file).catch(() => undefined);
  if (current && Buffer.compare(current, Buffer.from(bytes)) === 0) return false;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, bytes);
  return true;
}

async function readGeometry(socket: string, files: GeometryInput, base: string | undefined) {
  const resolve = (file: string) => {
    if (path.isAbsolute(file)) return file;
    if (!base) throw new Error(`geometry '${socket}': the relative path '${file}' needs a baseDirectory`);
    return path.resolve(base, file);
  };
  const glb = new Uint8Array(await readFile(resolve(files.glb)));
  if (glb.length < 12 || new TextDecoder().decode(glb.subarray(0, 4)) !== "glTF") throw new Error(`geometry '${socket}': ${files.glb} is not a GLB`);
  const glbPrint = { sha256: sha256Bytes(glb), byteLength: glb.length };
  if (files.sidecar === undefined) return { glb, glbPrint, sidecar: null, sidecarPrint: null, parsed: null };
  const sidecar = new Uint8Array(await readFile(resolve(files.sidecar)));
  let parsed: GeometrySidecar;
  try {
    parsed = parseGeometrySidecar(JSON.parse(new TextDecoder().decode(sidecar)), `geometry '${socket}' sidecar`);
  } catch (error) {
    throw new Error(`geometry '${socket}': ${files.sidecar} is not a valid sidecar: ${(error as Error).message}`);
  }
  if (parsed.glb.sha256 !== glbPrint.sha256 || parsed.glb.byteLength !== glbPrint.byteLength) {
    throw new Error(`geometry '${socket}': the sidecar ${files.sidecar} belongs to another GLB (its SHA-256 differs from ${files.glb})`);
  }
  return { glb, glbPrint, sidecar, sidecarPrint: { sha256: sha256Bytes(sidecar), byteLength: sidecar.length }, parsed };
}

function parseBundle(value: unknown, group: GeometryNodeGroup) {
  const bundle = object(value, "bundle");
  if (bundle.schema !== GEOMETRY_NODES_BUNDLE_SCHEMA || bundle.group !== group.name || !Array.isArray(bundle.outputs)) {
    throw new Error("the runner returned an invalid bundle");
  }
  const names = bundle.outputs.map((entry) => object(entry, "bundle output").socket);
  if (canonicalJson(names) !== canonicalJson(group.outputs.map((socket) => socket.name))) {
    throw new Error(`the runner returned outputs ${names.join(", ")}, the group declares ${group.outputs.map((s) => s.name).join(", ")}`);
  }
  return bundle.outputs.map((entry) => {
    const output = entry as { socket: string; glb: string; sidecar: string };
    return { socket: output.socket, glb: new Uint8Array(Buffer.from(output.glb, "base64")), sidecar: new Uint8Array(Buffer.from(output.sidecar, "base64")) };
  });
}

/**
 * Run one group of the reviewed library in the pinned Blender. Writes `<output>.glb` and `<output>.geometry.json` for
 * every output socket (lower-case, hyphenated), `geometry-nodes.receipt.json` and the underlying
 * `generation.receipt.json` into `outputDirectory`, rewriting only files whose bytes change. An unchanged request is a
 * cache hit (`cache: "hit"`), verified against its content hash; the same request on the same Blender writes the same
 * bytes.
 */
export async function runGeometryNodeGroup(request: GeometryNodesRequest, options: GeometryNodesRunOptions): Promise<GeometryNodesRunResult> {
  const parsed = parseGeometryNodesRequest(request);
  if (!path.isAbsolute(options.outputDirectory)) throw new Error("outputDirectory must be an absolute path");
  if (options.baseDirectory !== undefined && !path.isAbsolute(options.baseDirectory)) throw new Error("baseDirectory must be an absolute path");
  const listing = await listGeometryNodeGroups({
    ...(options.cacheDirectory === undefined ? {} : { cacheDirectory: options.cacheDirectory }),
    ...(parsed.blenderVersion === undefined ? {} : { blenderVersion: parsed.blenderVersion }),
  });
  const native = listing.groups.find((candidate) => candidate.name === parsed.group);
  const [external, operations] = native ? [] : await Promise.all([worldSources(parsed.group), meshOperations()]);
  const world = external?.groups.find((candidate) => candidate.name === parsed.group);
  const operation = operations?.groups.find((candidate) => candidate.name === parsed.group);
  const optional = operations?.operations.find((candidate) => candidate.group === operation)?.optional ?? [];
  const group = native ?? world ?? operation;
  if (!group) throw new Error(`the library has no group named '${parsed.group}'; it has ${[
    ...listing.groups.filter((g) => g.role === "group").map((g) => g.name), ...worldSourceNames, ...operations?.groups.map((g) => g.name) ?? [],
  ].map((name) => `'${name}'`).join(", ")}`);
  const { values, geometry: geometrySockets } = normalizeGeometryNodeValues(group, parsed);

  const sources = await geometryNodesSources();
  const groupDigest = native ? sources.digests.families[group.family] : group.digest;
  if (groupDigest !== group.digest) throw new Error(`the library changed while '${group.name}' was being prepared; run it again`);
  const identityGeometry: GeometryNodesIdentity["geometry"] = {}, shaderFamilies = new Set<string>();
  const files: Record<string, Uint8Array> = {}, inputs: Record<string, BlenderSpecInput> = {};
  const geometryArguments: Record<string, { glb: string; sidecar: string | null }> = {};
  const glbs: Record<string, Uint8Array> = {};
  for (const [index, socket] of geometrySockets.entries()) {
    const given = parsed.geometry?.[socket];
    if (given === undefined || given === null) {
      if (operation && !optional.includes(socket)) throw new Error(`${group.name}: geometry '${socket}' is not connected; the operation needs a mesh there`);
      identityGeometry[socket] = null;
      continue;
    }
    const read = await readGeometry(socket, given, options.baseDirectory);
    // The input's content must be its socket's kind (asset-tooling#1106): rejected here, before Blender runs.
    checkGeometryInputKind(group.name, group.inputs.find((candidate) => candidate.name === socket)!,
      geometryInputContent(read.glb, read.parsed, `geometry '${socket}': ${given.glb}`));
    if (native) checkNoObjectSpaceNormals(group.name, socket, read.glb);
    const materials = geometryMaterials(read.glb, `geometry '${socket}'`);
    checkGeometryMaterials(socket, materials, listing.groups);
    for (const { family } of materials) shaderFamilies.add(family);
    identityGeometry[socket] = { glb: read.glbPrint, sidecar: read.sidecarPrint };
    files[`geometry/${index}.glb`] = glbs[socket] = read.glb;
    inputs[`geometry.${index}.glb`] = { path: `geometry/${index}.glb`, sha256: read.glbPrint.sha256 };
    geometryArguments[socket] = { glb: `geometry.${index}.glb`, sidecar: null };
    if (read.sidecar && read.sidecarPrint) {
      files[`geometry/${index}.geometry.json`] = read.sidecar;
      inputs[`geometry.${index}.sidecar`] = { path: `geometry/${index}.geometry.json`, sha256: read.sidecarPrint.sha256 };
      geometryArguments[socket].sidecar = `geometry.${index}.sidecar`;
    }
  }
  const job = operation ? await meshJob(operations!, group.name, sources, [...shaderFamilies].sort())
    : world ? await worldJob(group.name, values, external!, sources.interchange)
      : libraryJob(sources, [group.family]);
  Object.assign(job.files, files);
  Object.assign(job.inputs, inputs);
  const blenderVersion = listing.blenderVersion;
  const identity = geometryNodesIdentity({
    library: { id: listing.library.id, version: listing.library.version, family: group.family, sha256: groupDigest },
    runner: { sha256: job.inputs.script.sha256 }, interchange: { sha256: sources.interchange.sha256 },
    group: group.name, values, geometry: identityGeometry, blenderVersion,
  });
  const cacheKey = geometryNodesCacheKey(identity);
  const check = operation?.name === CHECK_LEVELS ? await levelsCheck(values, glbs) : undefined;

  const replayCache = options.replay ? await mkdtemp(path.join(os.tmpdir(), "geometry-nodes-replay-")) : undefined;
  let run;
  try {
    run = await runRecipe({
      assetId: "geometry-nodes.run", blenderVersion, cache: replayCache ?? cacheDirectory(options), output: "bundle.json", ...job,
      arguments: { schemaVersion: 1, mode: "run", cacheKey, families: [group.family], group: group.name, digest: groupDigest, values, geometry: geometryArguments, ...(check ? { check: check.arguments } : {}) },
    });
  } catch (error) {
    throw blenderError(error, `running '${group.name}'`);
  } finally {
    if (replayCache) await rm(replayCache, { recursive: true, force: true });
  }
  check?.verify((run.generated.receipt.observations as { script: { observations: Parameters<typeof check.verify>[0] } }).script.observations);
  const outputs = parseBundle(JSON.parse(new TextDecoder().decode(run.bytes)), group);

  const out = options.outputDirectory;
  const used = new Set<string>();
  const written: GeometryNodesRunResult["outputs"] = {};
  const receiptOutputs: Record<string, unknown> = {};
  // Every output is checked before any file is written: a malformed or wrongly-kinded output writes nothing.
  const checked = outputs.map((output) => {
    const base = slug(output.socket);
    if (used.has(base)) throw new Error(`two outputs of '${group.name}' write ${base}.glb`);
    used.add(base);
    const sidecar = parseGeometrySidecar(JSON.parse(new TextDecoder().decode(output.sidecar)), `output '${output.socket}' sidecar`);
    if (sidecar.schema !== GEOMETRY_SIDECAR_SCHEMA) throw new Error(`output '${output.socket}': its sidecar is not ${GEOMETRY_SIDECAR_SCHEMA}`);
    if (sidecar.glb.sha256 !== sha256Bytes(output.glb) || sidecar.socket !== output.socket) throw new Error(`output '${output.socket}': its sidecar does not pin its GLB`);
    const declared = group.outputs.find((socket) => socket.name === output.socket)!;
    checkGeometryOutputKind(group.name, declared, sidecar);
    if (declared.type === "MATERIAL") checkGeometryInputKind(group.name, declared, geometryInputContent(output.glb, sidecar, `output '${output.socket}'`));
    return { output, base, sidecar };
  });
  for (const { output, base, sidecar } of checked) {
    const summary: GeometryOutputSummary = {
      mesh: sidecar.mesh && { points: sidecar.mesh.points, faces: sidecar.mesh.faces, triangles: sidecar.mesh.triangles },
      instances: sidecar.instances && { count: sidecar.instances.count },
      pointCloud: sidecar.pointCloud && { count: sidecar.pointCloud.count },
      curves: sidecar.curves && { count: sidecar.curves.count, points: sidecar.curves.pointCount },
    };
    const glbFile = { path: `${base}.glb`, sha256: sha256Bytes(output.glb), byteLength: output.glb.length };
    const sidecarFile = { path: `${base}.geometry.json`, sha256: sha256Bytes(output.sidecar), byteLength: output.sidecar.length };
    await writeIfChanged(path.join(out, glbFile.path), output.glb);
    await writeIfChanged(path.join(out, sidecarFile.path), output.sidecar);
    receiptOutputs[output.socket] = { glb: glbFile, sidecar: sidecarFile, summary };
    written[output.socket] = { glb: { ...glbFile, path: path.join(out, glbFile.path) }, sidecar: { ...sidecarFile, path: path.join(out, sidecarFile.path) }, summary };
  }

  const blender = run.generated.receipt.environment.components.find((component) => component.id === "blender") ?? {};
  const receipt = {
    schema: GEOMETRY_NODES_RECEIPT_SCHEMA,
    cacheKey,
    identity,
    blender: { version: blender.version, buildHash: blender.buildHash, executableSha256: blender.executableSha256 },
    generation: {
      generator: "external.blender.script@1",
      specSha256: run.generated.receipt.spec.sha256,
      outputSha256: run.generated.receipt.output.sha256,
      receipt: { path: "generation.receipt.json", sha256: sha256Bytes(run.receipt), byteLength: run.receipt.length },
    },
    outputs: receiptOutputs,
  };
  const receiptBytes = new TextEncoder().encode(stablePrettyJson(receipt));
  await writeIfChanged(path.join(out, "generation.receipt.json"), run.receipt);
  await writeIfChanged(path.join(out, "geometry-nodes.receipt.json"), receiptBytes);
  return {
    group: group.name, cacheKey, cache: options.replay ? "miss" : run.generated.cache.status, blenderVersion, outputs: written,
    receipt: { path: path.join(out, "geometry-nodes.receipt.json"), sha256: sha256Bytes(receiptBytes), byteLength: receiptBytes.length },
    generationReceipt: { path: path.join(out, "generation.receipt.json"), sha256: sha256Bytes(run.receipt), byteLength: run.receipt.length },
  };
}
