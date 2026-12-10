// The fence and wall family as components (#143, docs/fence-wall-kit.md): one style of the family, built through
// buildComponents (src/component-builds.ts, #139) so an edit reruns what depends on it and nothing else.
//
//   piece.<kind>        one piece at quarter turn 0, untextured (end, straight, corner, tee, cross)  adapters/blender/fence_wall.py
//   materials           the style's textured material (the Outpost kit's wood or stone)              adapters/blender/fence_wall.py
//   connection          the connection description, checked against every piece's port points      TypeScript
//   assembly.<kind>     one piece given its material                                                TypeScript (glTF-Transform)
//   preview.<name>      a preview layout: the pieces it uses, placed and given their material      TypeScript (glTF-Transform)
//   descriptor          the style's connection, ports, levels, bounds and collision proxies         TypeScript
//
// A piece reads only the shared parameters its style reads and its own kind's (`end.*`, `straight.*`, `junction.*`),
// so an edit to one kind reruns that piece, its assembly, the previews that use it and the descriptor; every other
// piece, the material and the connection description are reused (the connection reruns over the new piece and comes
// out the same bytes while the profile holds). A material edit reruns the material and everything dressed with it.
// Every step is an asset operation (src/fence-wall-recipe.ts's FENCE_WALL_OPERATIONS), so workflow-editor offers the
// same steps as nodes.
import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import { Document, Logger, NodeIO, type Material, type Mesh } from "@gltf-transform/core";
import { copyToDocument, prune, unpartition } from "@gltf-transform/functions";
import { resolveAssetObject, storeAssetObject, type AssetOperationRunContext, type AssetOperationRunRegistration } from "../src/asset-store.js";
import { blenderScriptSpec, runBlenderRecipe } from "../src/blender-recipe-run.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { buildComponents, type ComponentBuildOptions, type ComponentStage } from "../src/component-builds.js";
import {
  FENCE_WALL_FAMILY, FENCE_WALL_OPERATIONS, FENCE_WALL_PIECES, FENCE_WALL_PORTS, FENCE_WALL_STYLES, FENCE_WALL_TOLERANCE, FENCE_WALL_VECTORS, evaluateFenceWallLayout, fenceWallAnchor,
  fenceWallConnection, fenceWallMaterialArguments, fenceWallMaterialName, fenceWallPieceArguments, fenceWallPortPoints, fenceWallProxies,
  resolveFenceWall, turnPoint, validateFenceWallManifest, type FenceWallConnection, type FenceWallDirection, type FenceWallManifest,
  type FenceWallPiece, type FenceWallPlacement, type FenceWallRequest, type ResolvedFenceWall,
} from "../src/fence-wall-recipe.js";
import { executeGltfProductionImportOperation } from "../src/gltf-production-operations.js";
import { sha256Bytes } from "../src/hash.js";
import { documentBounds, round, single } from "../src/kit-bundle.js";
import { createAssetRef, type AssetOperationResult, type AssetRef, type CanonicalJsonObject } from "../src/operations.js";
import { withLightingAttributes } from "./baked-rock-kit.ts";

export const FENCE_WALL_COMPONENT_RECIPE = FENCE_WALL_FAMILY;
/** Bump when a stage's semantics change beyond its sources' hashes. */
export const FENCE_WALL_COMPONENTS_VERSION = 1;
export const FENCE_WALL_DESCRIPTOR_SCHEMA = "fence-wall-descriptor-v1";

const MANIFEST_URL = new URL("../assets/recipes/fence-wall.json", import.meta.url);
const SELF_URL = new URL(import.meta.url);
const RECIPE_URL = new URL("../src/fence-wall-recipe.ts", import.meta.url);

export async function readFenceWallManifest(): Promise<FenceWallManifest> {
  return validateFenceWallManifest(JSON.parse(await readFile(MANIFEST_URL, "utf8")));
}

type Source = { bytes: Uint8Array; sha256: string };
type Sources = { recipe: Source & { blenderVersion: string }; common: Source; outpost: Source; code: { recipe: string; components: string } };
let loaded: { stamp: string; sources: Promise<Sources> } | undefined;
let code: Promise<Sources["code"]> | undefined;
/** The files `fenceWallSources` reads; an edit to one (the recipe server running, #1067) reads them again. */
const SOURCE_FILES = ["fence_wall.py", "kit_common.py", "outpost.py", "release.json"].map((file) => new URL(`../adapters/blender/${file}`, import.meta.url));
/**
 * Every source a stage reads, hashed once until one of them changes on disk: the Blender recipe, its helpers, the
 * Outpost textures and this TypeScript (as this process loaded it).
 */
export async function fenceWallSources(): Promise<Sources> {
  code ??= (async () => ({ recipe: sha256Bytes(await readFile(RECIPE_URL)), components: sha256Bytes(await readFile(SELF_URL)) }))();
  const stamp = (await Promise.all(SOURCE_FILES.map((file) => stat(file).then((s) => `${s.size}:${s.mtimeMs}`, () => "missing")))).join("|");
  if (loaded?.stamp !== stamp) {
    loaded = {
      stamp, sources: (async () => {
        const [recipe, common, outpost] = await Promise.all([readBlenderRecipeSource("fence_wall.py"), readBlenderRecipeSource("kit_common.py"), readBlenderRecipeSource("outpost.py")]);
        return { recipe, common, outpost, code: await code! };
      })(),
    };
  }
  return loaded.sources;
}

const io = () => new NodeIO().setLogger(new Logger(Logger.Verbosity.WARN));
const readDocument = async (root: string, ref: AssetRef) => io().readBinary(new Uint8Array(await resolveAssetObject(root, ref)));
const readJson = async <T>(root: string, ref: AssetRef): Promise<T> => JSON.parse(Buffer.from(await resolveAssetObject(root, ref)).toString("utf8")) as T;
const storeJson = async (root: string, kind: string, value: unknown, metadata: CanonicalJsonObject = {}) =>
  (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(value as never)}\n`), kind, mediaType: "application/json", metadata: { recipe: FENCE_WALL_COMPONENT_RECIPE, ...metadata } })).asset;
const refs = (value: unknown): AssetRef[] => (Array.isArray(value) ? value : value === undefined ? [] : [value]).map((ref) => createAssetRef(ref));

// ---------------------------------------------------------------------------------------------------- Blender stages

/** One fence_wall.py run in a workspace named by its operation cache key; the GLB it writes, stored. */
async function runBlenderComponent(root: string, component: "piece" | "materials", args: CanonicalJsonObject, run: AssetOperationRunContext | undefined,
  store: { kind: string; metadata: (observations: Record<string, any>) => CanonicalJsonObject }): Promise<AssetOperationResult> {
  const s = await fenceWallSources();
  const workspace = path.join(root, "work", "fence-wall", run?.cacheKey ?? `${component}-${sha256Bytes(Buffer.from(canonicalJson(args))).slice(0, 16)}`);
  const files: Record<string, Uint8Array> = { "fence_wall.py": s.recipe.bytes, "kit_common.py": s.common.bytes, ...(component === "materials" ? { "outpost.py": s.outpost.bytes } : {}) };
  const spec = blenderScriptSpec({
    assetId: `fence-wall.${component}`,
    inputs: {
      script: { path: "fence_wall.py", sha256: s.recipe.sha256 }, common: { path: "kit_common.py", sha256: s.common.sha256 },
      ...(component === "materials" ? { outpost: { path: "outpost.py", sha256: s.outpost.sha256 } } : {}),
    },
    blenderVersion: s.recipe.blenderVersion, arguments: { schemaVersion: 1, component, ...args }, output: "out.glb",
  });
  const { glb, observations } = await runBlenderRecipe(root, { workspace, spec, files, kind: store.kind, metadata: { recipe: FENCE_WALL_COMPONENT_RECIPE, component } });
  const output = (await storeAssetObject(root, {
    bytes: new Uint8Array(await resolveAssetObject(root, glb)), kind: store.kind, mediaType: "model/gltf-binary",
    metadata: { recipe: FENCE_WALL_COMPONENT_RECIPE, component, ...store.metadata(observations) },
  })).asset;
  return { outputs: { output }, observations: observations as CanonicalJsonObject };
}

// ---------------------------------------------------------------------------------------------------- assembly

/** A quarter turn's rotation about +Y as a quaternion: counter-clockwise seen from above, east turning to north. */
export const turnQuaternion = (turns: number): [number, number, number, number] => {
  const half = (turns * Math.PI) / 4;
  return [0, round(Math.sin(half)), 0, round(Math.cos(half))];
};

/**
 * Placed pieces as one glTF document: a root node `key`, one child `<id>.<piece>` per placement at its cell and quarter
 * turn, each piece's mesh stored once and shared, its placeholder bound to the material set's textured material of
 * that name (none left untextured), then tangents and a white COLOR_0 for the engines (withLightingAttributes).
 */
export async function assemble(root: string, key: string, cell: number, placements: readonly FenceWallPlacement[], inputs: { pieces: AssetRef[]; materials: AssetRef }) {
  checkAssemblyInputs(cell, placements, inputs);
  const target = new Document().setLogger(new Logger(Logger.Verbosity.WARN));
  target.createBuffer();
  const scene = target.createScene(key);
  const top = target.createNode(key);
  scene.addChild(top);
  const library = await readDocument(root, inputs.materials);
  const libraryMap = copyToDocument(target, library, library.getRoot().listMaterials());
  const materials = new Map<string, Material>();
  for (const material of library.getRoot().listMaterials()) materials.set(material.getName(), libraryMap.get(material) as Material);
  const meshes = new Map<string, Mesh>();
  for (const ref of inputs.pieces) {
    const piece = String(ref.metadata.piece);
    const source = await readDocument(root, ref);
    const [sourceMesh] = source.getRoot().listMeshes();
    if (!sourceMesh || source.getRoot().listMeshes().length !== 1) throw new Error(`${piece}: a piece GLB holds exactly one mesh`);
    const map = copyToDocument(target, source, [sourceMesh]);
    const mesh = map.get(sourceMesh) as Mesh;
    for (const primitive of mesh.listPrimitives()) {
      const name = primitive.getMaterial()?.getName() ?? "(none)";
      const bound = materials.get(name);
      if (!bound) throw new Error(`${piece}: the material set has no ${name}`);
      primitive.setMaterial(bound);
    }
    mesh.setName(`fence-wall.${String(ref.metadata.style)}.${piece}`);
    meshes.set(piece, mesh);
  }
  for (const p of placements) {
    const mesh = meshes.get(p.piece);
    if (!mesh) throw new Error(`${key}: placement ${p.id} needs the ${p.piece} piece`);
    top.addChild(target.createNode(`${p.id}.${p.piece}`).setMesh(mesh).setTranslation([round(p.cell[0] * cell), 0, round(p.cell[1] * cell)]).setRotation(turnQuaternion(p.turns)));
  }
  // The placeholders and anything the copies brought along that no node uses.
  await target.transform(prune(), unpartition());
  await withLightingAttributes(target);
  return target;
}

/** Triangles a document draws: each node's mesh counted once per node (kit-bundle's `triangles` counts meshes once). */
export function drawnTriangles(document: Document) {
  let total = 0;
  for (const node of document.getRoot().listNodes()) {
    for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
      const indices = primitive.getIndices();
      total += (indices ? indices.getCount() : primitive.getAttribute("POSITION")!.getCount()) / 3;
    }
  }
  return total;
}

// ---------------------------------------------------------------------------------------------------- the connection

/**
 * The connection description, checked against the pieces as built: every declared port of every piece has exactly the
 * profile's points on its plane (within the position tolerance), and no piece has a point on a plane where it declares
 * no port. A piece that would not meet its neighbours fails the build here, before anything is assembled.
 */
export function checkPieceAgainstConnection(connection: { profile: Pick<FenceWallConnection["profile"], "points">; grid: { cell: number } }, piece: FenceWallPiece, observed: Record<string, number[][]>) {
  const problems: string[] = [];
  const declared = FENCE_WALL_PORTS[piece];
  for (const direction of Object.keys(observed)) if (!declared.includes(direction as FenceWallDirection)) problems.push(`${piece} has geometry on its ${direction} edge, where it has no port`);
  for (const direction of declared) {
    const expected = fenceWallPortPoints(connection.profile, direction, connection.grid.cell).map((p) => p.join(","));
    const got = observed[direction] ?? [];
    const key = (p: readonly number[]) => p.map((c) => Math.round(c / FENCE_WALL_TOLERANCE.position)).join(",");
    const want = new Set(fenceWallPortPoints(connection.profile, direction, connection.grid.cell).map(key));
    const have = new Set(got.map(key));
    if (want.size !== have.size || [...want].some((p) => !have.has(p))) {
      problems.push(`${piece}'s ${direction} port has ${got.length} points on its plane, not the profile's ${expected.length}: ${canonicalJson(got as never)} vs ${canonicalJson(expected as never)}`);
    }
  }
  return problems;
}

/**
 * Assembly can also run as a standalone workflow node, without the family connection stage. Infer a common
 * cross-section from the selected pieces' recorded port geometry, and use the same point and layout checks.
 * Only selected pieces are needed; a change to an unrelated piece does not invalidate this assembly.
 */
function checkAssemblyInputs(cell: number, placements: readonly FenceWallPlacement[], inputs: { pieces: AssetRef[]; materials: AssetRef }) {
  if (!Number.isFinite(cell) || cell < 1 || cell > 4) throw new Error("fence-wall assembly: cell must be 1..4 metres");
  const style = inputs.materials.metadata.style;
  if (!FENCE_WALL_STYLES.includes(style as (typeof FENCE_WALL_STYLES)[number])) throw new Error("fence-wall assembly: the material library needs a valid style");
  const pieces = new Map<FenceWallPiece, Record<string, number[][]>>();
  for (const ref of inputs.pieces) {
    const piece = ref.metadata.piece as FenceWallPiece;
    if (!FENCE_WALL_PIECES.includes(piece)) throw new Error("fence-wall assembly: unknown piece");
    if (pieces.has(piece)) throw new Error(`fence-wall assembly: duplicate piece '${piece}'`);
    if (ref.metadata.style !== style) throw new Error(`fence-wall assembly: '${piece}' has a different style from the materials`);
    const ports = ref.metadata.ports as unknown as Record<string, number[][]>;
    if (!ports || typeof ports !== "object" || Array.isArray(ports) || Object.values(ports).some((points) =>
      !Array.isArray(points) || !points.length || points.some((point) => !Array.isArray(point) || point.length !== 3 || !point.every(Number.isFinite)))) {
      throw new Error(`fence-wall assembly: '${piece}' has invalid port points`);
    }
    pieces.set(piece, ports);
  }
  const first = pieces.entries().next().value;
  if (!first) throw new Error("fence-wall assembly: no pieces");
  const [firstPiece, firstPorts] = first;
  const direction = FENCE_WALL_PORTS[firstPiece][0]!;
  const port = firstPorts[direction];
  if (!port?.length) throw new Error(`fence-wall assembly: '${firstPiece}' is missing its ${direction} port`);
  const [dx, dz] = FENCE_WALL_VECTORS[direction];
  const points = port.map(([x, y, z]): [number, number] => [dz * x! - dx * z!, y!]);
  const connection = { grid: { cell }, profile: { points } };
  // The profile is symmetric: opposite-facing port frames reverse their across axis.
  const mirrored = { grid: { cell }, profile: { points: points.map(([across, up]): [number, number] => [-across, up]) } };
  const asymmetry = checkPieceAgainstConnection(mirrored, firstPiece, firstPorts);
  if (asymmetry.length) throw new Error(`fence-wall assembly: asymmetric profile or wrong cell: ${asymmetry.join("; ")}`);
  for (const [piece, ports] of pieces) {
    const problems = checkPieceAgainstConnection(connection, piece, ports);
    if (problems.length) throw new Error(`fence-wall assembly: incompatible profile: ${problems.join("; ")}`);
  }
  if (!Array.isArray(placements) || !placements.length) throw new Error("fence-wall assembly: no placements");
  const report = evaluateFenceWallLayout(placements.map((p) => ({ ...p, profile: "checked-common-profile" })));
  for (const p of placements) if (!pieces.has(p.piece)) throw new Error(`fence-wall assembly: placement '${p.id}' needs the ${p.piece} piece`);
  // A standalone piece or partial run may have open ends. Two occupied neighbours must agree.
  if (report.mismatches.length) throw new Error(`fence-wall assembly: mismatched neighbouring ports: ${canonicalJson(report.mismatches)}`);
}

// ---------------------------------------------------------------------------------------------------- the stages

const implementation = (backend: string, extra: Record<string, string> = {}) =>
  ({ id: "asset-tooling.fence-wall-components", version: String(FENCE_WALL_COMPONENTS_VERSION), backend, ...extra }) as CanonicalJsonObject & { [key: string]: string };
const reg = (descriptor: (typeof FENCE_WALL_OPERATIONS)[keyof typeof FENCE_WALL_OPERATIONS], impl: CanonicalJsonObject,
  execute: AssetOperationRunRegistration["execute"]): AssetOperationRunRegistration => ({ descriptor, implementation: impl as never, execute });

/** The TypeScript stages' registrations: no Blender, so a workflow or a test runs them on any machine. */
export async function fenceWallTypeScriptRegistrations() {
  const { code } = await fenceWallSources();
  const bun = implementation("bun", { recipe: code.recipe, components: code.components });
  return {
    connection: reg(FENCE_WALL_OPERATIONS.connection, bun, async (root, invocation) => {
      const connection = invocation.parameters.connection as unknown as FenceWallConnection;
      const problems = refs(invocation.inputs.pieces).flatMap((ref) => checkPieceAgainstConnection(connection, ref.metadata.piece as FenceWallPiece, ref.metadata.ports as Record<string, number[][]>));
      if (problems.length) throw new Error(`fence-wall pieces miss the ${connection.style} profile:\n${problems.join("\n")}`);
      return { outputs: { output: await storeJson(root, "fence-wall-connection", connection, { component: "connection", style: connection.style, profile: connection.profile.id }) },
        observations: { pieces: refs(invocation.inputs.pieces).length, profile: connection.profile.id, points: connection.profile.points.length } };
    }),
    assembly: reg(FENCE_WALL_OPERATIONS.assembly, bun, async (root, invocation) => {
      const { key, cell, placements } = invocation.parameters as unknown as { key: string; cell: number; placements: FenceWallPlacement[] };
      const document = await assemble(root, key, cell, placements, { pieces: refs(invocation.inputs.pieces), materials: createAssetRef(invocation.inputs.materials) });
      const stored = (await storeAssetObject(root, { bytes: await io().writeBinary(document), kind: "mesh", mediaType: "model/gltf-binary", metadata: { recipe: FENCE_WALL_COMPONENT_RECIPE, component: "assembly", key } })).asset;
      const output = single(await executeGltfProductionImportOperation(root, { inputs: { source: stored }, parameters: { policy: { allowedValidatorWarnings: [] } } }));
      return { outputs: { output }, observations: { key, triangles: drawnTriangles(document), nodes: placements.length, materials: document.getRoot().listMaterials().map((m) => m.getName()).sort() } };
    }),
    descriptor: reg(FENCE_WALL_OPERATIONS.descriptor, bun, async (root, invocation) => {
      const connection = await readJson<FenceWallConnection>(root, createAssetRef(invocation.inputs.connection));
      const { variant, entries } = invocation.parameters as unknown as { variant: string; entries: DescriptorEntry[] };
      const assemblies = refs(invocation.inputs.assemblies);
      if (assemblies.length !== entries.length) throw new Error("fence-wall descriptor: one assembly per entry");
      const assets = [];
      for (const [index, entry] of entries.entries()) {
        const document = await readDocument(root, assemblies[index]!);
        const bounds = documentBounds(document);
        const center = bounds.min.map((v, i) => round((v + bounds.max[i]!) / 2));
        const radius = round(Math.hypot(...bounds.max.map((v, i) => (v - bounds.min[i]!) / 2)));
        const drawn = drawnTriangles(document);
        assets.push({
          ...entry, triangles: drawn, bounds, materials: document.getRoot().listMaterials().map((m) => m.getName()).sort(),
          // One level: the pieces are 100 to 400 triangles, and a coarser level would have to keep the port profile's points.
          lods: { boundingSphere: { center, radius }, levels: [{ level: "lod0", variant: "default", triangles: drawn, minScreenSize: 0 }] },
        });
      }
      const descriptor = { variant, connection, assets };
      return { outputs: { output: await storeJson(root, "fence-wall-descriptor", descriptor, { component: "descriptor", variant }) }, observations: { entries: assets.length } };
    }),
  };
}

async function registrations() {
  const s = await fenceWallSources();
  const blender = implementation("external.blender.script@1", { blenderVersion: s.recipe.blenderVersion, script: s.recipe.sha256, common: s.common.sha256 });
  return {
    ...(await fenceWallTypeScriptRegistrations()),
    piece: reg(FENCE_WALL_OPERATIONS.piece, blender, (root, invocation, _context, run) => runBlenderComponent(root, "piece", invocation.parameters as CanonicalJsonObject, run, {
      kind: "fence-wall-piece", metadata: (o) => ({ style: o.style, piece: o.piece, triangles: o.triangleCount, bounds: o.bounds, ports: o.ports }),
    })),
    materials: reg(FENCE_WALL_OPERATIONS.materials, { ...blender, outpost: s.outpost.sha256 }, (root, invocation, _context, run) =>
      runBlenderComponent(root, "materials", invocation.parameters as CanonicalJsonObject, run, { kind: "fence-wall-material-library", metadata: (o) => ({ style: o.style, materials: o.materials, images: o.images }) })),
  };
}

/** One descriptor entry before its measurements: a piece (ports, anchors, proxies) or a preview (placements, evaluation). */
export type DescriptorEntry = CanonicalJsonObject & { key: string; kind: "piece" | "preview" };

export const pieceKey = (variant: string, piece: string) => `fence-wall.${variant}.${piece}`;
export const previewKey = (variant: string, preview: string) => `fence-wall.${variant}.preview.${preview}`;

/** A preview's collision proxies: each placement's piece proxies, turned and moved to its cell. */
function placedProxies(resolved: ResolvedFenceWall, cell: number, placements: readonly FenceWallPlacement[]) {
  return placements.flatMap((p) => fenceWallProxies(resolved, p.piece).map((box) => {
    const center = turnPoint(box.center, p.turns);
    const size = p.turns % 2 ? [box.size[2], box.size[1], box.size[0]] : box.size;
    return { name: `${p.id}.${box.name}`, center: [round(center[0] + p.cell[0] * cell), center[1], round(center[2] + p.cell[1] * cell)], size };
  }));
}

/**
 * The component stages of one style, in dependency order. Their ids are stable: `piece.<kind>`, `assembly.<kind>`,
 * `preview.<name>`. `order: "reversed"` lists the pieces, assemblies and previews the other way round, for the evidence
 * that generation order changes no output.
 */
export async function fenceWallStages(request: FenceWallRequest & { variant: string; order?: "manifest" | "reversed" }, manifest?: FenceWallManifest): Promise<ComponentStage[]> {
  manifest ??= await readFenceWallManifest();
  const resolved = resolveFenceWall(manifest, request);
  const r = await registrations();
  const cell = resolved.params.cell as number;
  const connection = fenceWallConnection(resolved);
  const ordered = <T>(list: readonly T[]) => (request.order === "reversed" ? [...list].reverse() : [...list]);
  const stage = (id: string, registration: AssetOperationRunRegistration, parameters: CanonicalJsonObject, inputs: ComponentStage["inputs"] = {},
    elements?: (result: AssetOperationResult) => number): ComponentStage => ({ id, registration, parameters, inputs, ...(elements ? { elements } : {}) });
  const count = (field: string) => (result: AssetOperationResult) => Number((result.observations as Record<string, unknown>)[field] ?? 0);
  const pieces = FENCE_WALL_PIECES.map((piece) => `piece.${piece}`);
  const previews = Object.entries(manifest.previews);
  const entries: DescriptorEntry[] = [
    ...FENCE_WALL_PIECES.map((piece): DescriptorEntry => ({
      key: pieceKey(request.variant, piece), kind: "piece", piece, style: resolved.style, profile: connection.profile.id,
      ports: FENCE_WALL_PORTS[piece].map((direction) => ({ direction, anchor: fenceWallAnchor(direction, cell) })) as never,
      collisionProxies: fenceWallProxies(resolved, piece) as never,
    })),
    ...previews.map(([name, preview]): DescriptorEntry => ({
      key: previewKey(request.variant, name), kind: "preview", preview: name, style: resolved.style, profile: connection.profile.id,
      placements: preview.placements as never,
      evaluation: evaluateFenceWallLayout(preview.placements.map((p) => ({ ...p, profile: connection.profile.id }))) as never,
      collisionProxies: placedProxies(resolved, cell, preview.placements) as never,
    })),
  ];
  return [
    ...ordered(FENCE_WALL_PIECES).map((piece) => stage(`piece.${piece}`, r.piece, fenceWallPieceArguments(manifest, resolved, piece) as unknown as CanonicalJsonObject, {}, count("triangleCount"))),
    stage("materials", r.materials, fenceWallMaterialArguments(resolved) as unknown as CanonicalJsonObject, {}, (result) => ((result.observations as { images?: unknown[] }).images ?? []).length),
    stage("connection", r.connection, { connection: connection as unknown as CanonicalJsonObject }, { pieces }, count("points")),
    ...ordered(FENCE_WALL_PIECES).map((piece) => stage(`assembly.${piece}`, r.assembly, {
      key: pieceKey(request.variant, piece), cell, placements: [{ id: "piece", piece, cell: [0, 0], turns: 0 }] as never,
    }, { pieces: [`piece.${piece}`], materials: "materials" }, count("triangles"))),
    ...ordered(previews).map(([name, preview]) => stage(`preview.${name}`, r.assembly, { key: previewKey(request.variant, name), cell, placements: preview.placements as never },
      { pieces: FENCE_WALL_PIECES.filter((piece) => preview.placements.some((p) => p.piece === piece)).map((piece) => `piece.${piece}`), materials: "materials" }, count("triangles"))),
    stage("descriptor", r.descriptor, { variant: request.variant, entries: entries as never }, {
      connection: "connection", assemblies: [...FENCE_WALL_PIECES.map((piece) => `assembly.${piece}`), ...previews.map(([name]) => `preview.${name}`)],
    }),
  ];
}

/** Build one style's components under `root`, reusing unchanged ones (and keeping `preserve`d ones). */
export async function buildFenceWall(root: string, request: FenceWallRequest & { variant: string; order?: "manifest" | "reversed" }, options?: ComponentBuildOptions) {
  return buildComponents(root, FENCE_WALL_COMPONENT_RECIPE, await fenceWallStages(request), options);
}

/** The workflow registrations of the family's operations, for createAssetOperationWorkflowExecutor. */
export async function fenceWallWorkflowRegistrations() {
  return Object.values(await registrations()).map((registration) => ({ operation: registration.descriptor, execute: (root: string, invocation: never, context: never) => registration.execute(root, invocation, context) }));
}
