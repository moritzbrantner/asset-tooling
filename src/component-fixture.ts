// The two-component mesh fixture of partial regeneration (#139): a small, independently authored sapling of a stem and
// named leaf clusters attached to it, assembled with a palette. It exercises every rule of a component build in
// milliseconds (docs/partial-regeneration.md#the-two-component-fixture): the stem depends on the structure seed group
// and its shape; each cluster on the foliage seed group, its own id and settings and the stem it attaches to; the
// assembly on the palette and its parts. Clusters are keyed by id, so declaration order never changes an identity, and
// each card is hashed from (cluster seed, card index), so raising a cluster's count keeps its earlier cards.
import { Document, NodeIO } from "@gltf-transform/core";
import { resolveAssetObject, storeAssetObject } from "./asset-store.js";
import { canonicalJson, compareCodeUnitStrings } from "./canonical.js";
import { buildComponents, componentSeed, type ComponentBuildOptions, type ComponentStage } from "./component-builds.js";
import { sha256Text } from "./hash.js";
import { createAssetOperationDescriptor, createAssetRef, type AssetOperationResult, type AssetRef } from "./operations.js";

export const SAPLING_FIXTURE_RECIPE = "sapling-fixture";
/** Bump when a component's generation semantics change: every identity changes with it. */
export const SAPLING_FIXTURE_VERSION = 1;
const GLB = "model/gltf-binary";

export type SaplingCluster = { id: string; count: number; size: number; spread: number };
export type SaplingFixture = {
  schemaVersion: 1;
  /** Named seed groups: the stem draws only from `structure`, the clusters only from `foliage`. */
  seeds: { structure: number; foliage: number };
  stem: { height: number; radius: number; sides: number; segments: number; bend: number };
  clusters: SaplingCluster[];
  palette: { bark: string; leaf: string };
};

const scene = (id: string) => ({ id, assetKinds: ["scene"], mediaTypes: [GLB] });
const DESCRIPTORS = {
  stem: createAssetOperationDescriptor({ schemaVersion: 1, id: "fixture.sapling.stem", version: "1", category: "procedural.mesh", inputs: [], outputs: [scene("output")], parameterSchema: { type: "object" } }),
  leaves: createAssetOperationDescriptor({ schemaVersion: 1, id: "fixture.sapling.leaves", version: "1", category: "procedural.mesh", inputs: [scene("stem")], outputs: [scene("output")], parameterSchema: { type: "object" } }),
  assembly: createAssetOperationDescriptor({
    schemaVersion: 1, id: "fixture.sapling.assembly", version: "1", category: "scene.compose",
    inputs: [scene("stem"), { ...scene("leaves"), cardinality: { min: 0, max: 16 }, required: false }], outputs: [scene("output")], parameterSchema: { type: "object" },
  }),
};

function record(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object`);
  const v = value as Record<string, unknown>;
  if (Object.keys(v).some((k) => !keys.includes(k)) || keys.some((k) => !Object.hasOwn(v, k))) throw new Error(`${label} requires exactly ${keys.join(", ")}`);
  return v;
}
function num(value: unknown, label: string, min: number, max: number, integer = false): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) throw new Error(`${label} must be ${integer ? "an integer" : "a number"} in ${min}..${max}`);
  return value;
}
const colour = (value: unknown, label: string) => {
  if (typeof value !== "string" || !/^#[0-9a-f]{6}$/.test(value)) throw new Error(`${label} must be a lowercase #rrggbb colour`);
  return value;
};

/** Validates a fixture; clusters come back ordered by id, so their declaration order never changes an identity. */
export function normalizeSaplingFixture(value: unknown): SaplingFixture {
  const v = record(value, ["schemaVersion", "seeds", "stem", "clusters", "palette"], "sapling fixture");
  if (v.schemaVersion !== 1) throw new Error("sapling fixture schemaVersion must be 1");
  const seeds = record(v.seeds, ["structure", "foliage"], "seeds");
  const stem = record(v.stem, ["height", "radius", "sides", "segments", "bend"], "stem");
  const palette = record(v.palette, ["bark", "leaf"], "palette");
  if (!Array.isArray(v.clusters) || v.clusters.length > 16) throw new Error("clusters must be a list of at most 16");
  const ids = new Set<string>();
  const clusters = v.clusters.map((raw, index) => {
    const c = record(raw, ["id", "count", "size", "spread"], `clusters[${index}]`);
    if (typeof c.id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(c.id)) throw new Error(`clusters[${index}].id must be a lowercase token`);
    if (ids.has(c.id)) throw new Error(`duplicate cluster '${c.id}'`);
    ids.add(c.id);
    return { id: c.id, count: num(c.count, `${c.id}.count`, 1, 256, true), size: num(c.size, `${c.id}.size`, 0.01, 2), spread: num(c.spread, `${c.id}.spread`, 0, 1) };
  }).sort((a, b) => compareCodeUnitStrings(a.id, b.id));
  return {
    schemaVersion: 1,
    seeds: { structure: num(seeds.structure, "seeds.structure", 0, 0xffffffff, true), foliage: num(seeds.foliage, "seeds.foliage", 0, 0xffffffff, true) },
    stem: {
      height: num(stem.height, "stem.height", 0.1, 20), radius: num(stem.radius, "stem.radius", 0.005, 1), sides: num(stem.sides, "stem.sides", 3, 16, true),
      segments: num(stem.segments, "stem.segments", 1, 16, true), bend: num(stem.bend, "stem.bend", 0, 0.5),
    },
    clusters, palette: { bark: colour(palette.bark, "palette.bark"), leaf: colour(palette.leaf, "palette.leaf") },
  };
}

/** Eight unit floats from one hash of `key`. */
function unitHashes(key: unknown): number[] {
  const digest = sha256Text(canonicalJson(key as never));
  return Array.from({ length: 8 }, (_unused, i) => Number.parseInt(digest.slice(i * 8, i * 8 + 8), 16) / 2 ** 32);
}
const r6 = (x: number) => { const r = Math.round(x * 1e6) / 1e6; return r === 0 ? 0 : r; };

async function glb(name: string, positions: number[], normals: number[], indices: number[], extras: Record<string, unknown>): Promise<Uint8Array> {
  const document = new Document();
  const buffer = document.createBuffer();
  const accessor = (type: "VEC3" | "SCALAR", array: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const primitive = document.createPrimitive().setAttribute("POSITION", accessor("VEC3", new Float32Array(positions)))
    .setAttribute("NORMAL", accessor("VEC3", new Float32Array(normals))).setIndices(accessor("SCALAR", new Uint16Array(indices)));
  const node = document.createNode(name).setMesh(document.createMesh(name).addPrimitive(primitive)).setExtras(extras);
  document.createScene(name).addChild(node);
  return new NodeIO().writeBinary(document);
}

async function store(root: string, bytes: Uint8Array, metadata: Record<string, string | number>): Promise<AssetRef> {
  return (await storeAssetObject(root, { bytes, kind: "scene", mediaType: GLB, metadata })).asset;
}

/** The stem: a tapered tube bent by its structure seed; its upper rings' vertices are the clusters' attachment points. */
async function executeStem(root: string, { parameters }: { parameters: Record<string, any> }): Promise<AssetOperationResult> {
  const { height, radius, sides, segments, bend } = parameters.stem, seed = parameters.seed as number;
  const positions: number[] = [], normals: number[] = [], indices: number[] = [], attachments: number[][] = [];
  let cx = 0, cz = 0;
  for (let i = 0; i <= segments; i += 1) {
    const [a, b] = unitHashes({ seed, ring: i });
    if (i) { cx += (a! - 0.5) * bend * height / segments; cz += (b! - 0.5) * bend * height / segments; }
    const y = height * i / segments, r = radius * (1 - 0.6 * i / segments);
    for (let k = 0; k < sides; k += 1) {
      const t = 2 * Math.PI * k / sides, nx = Math.cos(t), nz = Math.sin(t);
      const p = [r6(cx + nx * r), r6(y), r6(cz + nz * r)];
      positions.push(...p); normals.push(r6(nx), 0, r6(nz));
      if (2 * i >= segments) attachments.push(p);
    }
  }
  for (let i = 0; i < segments; i += 1) for (let k = 0; k < sides; k += 1) {
    const a = i * sides + k, b = i * sides + (k + 1) % sides, c = a + sides, d = b + sides;
    indices.push(a, c, b, b, c, d);
  }
  const output = await store(root, await glb("stem", positions, normals, indices, { attachments }), { fixture: SAPLING_FIXTURE_RECIPE, component: "stem" });
  return { outputs: { output }, observations: { vertices: positions.length / 3, attachments: attachments.length } };
}

/** One leaf cluster: `count` cards, card k hashed from (cluster seed, k), each on a hashed attachment point of the stem. */
async function executeLeaves(root: string, { parameters, inputs }: { parameters: Record<string, any>; inputs: Record<string, any> }): Promise<AssetOperationResult> {
  const stem = await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, createAssetRef(inputs.stem))));
  const points = (stem.getRoot().listNodes().find((n) => n.getName() === "stem")?.getExtras().attachments ?? []) as number[][];
  if (!points.length) throw new Error("the stem has no attachment points");
  const { id, count, size, spread } = parameters.cluster, seed = parameters.seed as number;
  const positions: number[] = [], normals: number[] = [], indices: number[] = [], cards: string[] = [];
  for (let k = 0; k < count; k += 1) {
    const [pick, turn, tilt, grow] = unitHashes({ seed, cluster: id, card: k });
    const at = points[Math.floor(pick! * points.length)]!, s = size * (0.75 + 0.5 * grow!);
    const yaw = 2 * Math.PI * turn!, lean = (0.2 + 0.8 * spread) * (tilt! - 0.5) * Math.PI / 2;
    const out = [Math.cos(yaw) * Math.cos(lean), Math.sin(lean), Math.sin(yaw) * Math.cos(lean)], side = [-Math.sin(yaw), 0, Math.cos(yaw)];
    const centre = at.map((c, j) => c + out[j]! * s * 0.6);
    const base = positions.length / 3;
    for (const [u, v] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] as const) {
      positions.push(...centre.map((c, j) => r6(c + side[j]! * u * s + (j === 1 ? v * s : 0))));
      normals.push(...out.map(r6));
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    cards.push(`${id}:${k}`);
  }
  const output = await store(root, await glb(`leaves.${id}`, positions, normals, indices, { cards }), { fixture: SAPLING_FIXTURE_RECIPE, component: `leaves.${id}` });
  return { outputs: { output }, observations: { cards: count, vertices: positions.length / 3 } };
}

const linear = (hex: string) => [1, 3, 5].map((i) => { const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });

/** The package: the stem and every cluster as one GLB, bark and leaf materials from the palette. It copies, never generates. */
async function executeAssembly(root: string, { parameters, inputs }: { parameters: Record<string, any>; inputs: Record<string, any> }): Promise<AssetOperationResult> {
  const document = new Document(), buffer = document.createBuffer(), io = new NodeIO();
  const material = (name: string, hex: string) => document.createMaterial(name).setBaseColorFactor([...linear(hex), 1] as [number, number, number, number]);
  const bark = material("bark", parameters.palette.bark), leaf = material("leaf", parameters.palette.leaf);
  const parent = document.createNode("sapling");
  document.createScene("sapling").addChild(parent);
  const parts = [createAssetRef(inputs.stem), ...((inputs.leaves ?? []) as unknown[]).map((ref) => createAssetRef(ref))];
  for (const [index, part] of parts.entries()) {
    const source = await io.readBinary(new Uint8Array(await resolveAssetObject(root, part)));
    for (const node of source.getRoot().listNodes()) {
      const primitive = node.getMesh()?.listPrimitives()[0];
      if (!primitive) continue;
      const copy = (accessor: ReturnType<typeof primitive.getIndices>) => document.createAccessor().setType(accessor!.getType()).setArray(accessor!.getArray()!.slice()).setBuffer(buffer);
      const target = document.createPrimitive().setAttribute("POSITION", copy(primitive.getAttribute("POSITION"))).setAttribute("NORMAL", copy(primitive.getAttribute("NORMAL")))
        .setIndices(copy(primitive.getIndices())).setMaterial(index === 0 ? bark : leaf);
      parent.addChild(document.createNode(node.getName()).setMesh(document.createMesh(node.getName()).addPrimitive(target)).setExtras(node.getExtras()));
    }
  }
  const output = await store(root, await io.writeBinary(document), { fixture: SAPLING_FIXTURE_RECIPE, component: "assembly" });
  return { outputs: { output }, observations: { parts: parts.length } };
}

const IMPLEMENTATION = { id: "asset-tooling.sapling-fixture", version: String(SAPLING_FIXTURE_VERSION) };
/** The executors, exported so tests can count calls: a reused or preserved component must not reach its executor. */
export const SAPLING_FIXTURE_EXECUTORS = { stem: executeStem, leaves: executeLeaves, assembly: executeAssembly };
const registration = (kind: keyof typeof DESCRIPTORS) => ({
  descriptor: DESCRIPTORS[kind], implementation: IMPLEMENTATION,
  execute: (root: string, invocation: any) => SAPLING_FIXTURE_EXECUTORS[kind](root, invocation),
});

/** The fixture's stages: `stem`, then one `leaves.<id>` per cluster in id order, then `assembly`. */
export function saplingFixtureStages(value: unknown): ComponentStage[] {
  const f = normalizeSaplingFixture(value);
  const seed = (group: "structure" | "foliage", component: string) =>
    componentSeed({ recipe: SAPLING_FIXTURE_RECIPE, version: SAPLING_FIXTURE_VERSION, group, seed: f.seeds[group], component });
  return [
    { id: "stem", registration: registration("stem"), parameters: { stem: f.stem, seed: seed("structure", "stem") }, elements: (r) => r.observations.vertices as number },
    ...f.clusters.map((cluster): ComponentStage => ({
      id: `leaves.${cluster.id}`, registration: registration("leaves"), parameters: { cluster, seed: seed("foliage", `leaves.${cluster.id}`) },
      inputs: { stem: "stem" }, elements: (r) => r.observations.cards as number,
    })),
    { id: "assembly", registration: registration("assembly"), parameters: { palette: f.palette }, inputs: { stem: "stem", leaves: f.clusters.map((c) => `leaves.${c.id}`) } },
  ];
}

/** Build the fixture under `root`, reusing unchanged components (and keeping `preserve`d ones). */
export const buildSaplingFixture = (root: string, value: unknown, options?: ComponentBuildOptions) => buildComponents(root, SAPLING_FIXTURE_RECIPE, saplingFixtureStages(value), options);

/** The fixture this example and its tests start from. */
export const SAPLING_FIXTURE: SaplingFixture = {
  schemaVersion: 1, seeds: { structure: 7, foliage: 11 },
  stem: { height: 2, radius: 0.06, sides: 6, segments: 5, bend: 0.25 },
  clusters: [{ id: "crown", count: 12, size: 0.3, spread: 0.6 }, { id: "low", count: 6, size: 0.22, spread: 0.3 }],
  palette: { bark: "#6b5a48", leaf: "#5d8a3a" },
};
