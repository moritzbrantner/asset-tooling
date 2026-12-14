// The Greyhaven Outpost house family as components (#1004, docs/outpost-house-recipe.md): one house of the family,
// built through buildComponents (src/component-builds.ts, #139) so an edit reruns what depends on it and nothing else.
//
//   plan                      footprint, roofline, elevations, chimney (seed group layout)     TypeScript
//   module.<part>             each authored module the plan uses, untextured                   adapters/blender/outpost_house.py
//   lod1.<part>               its lod.py collapse (the kit's lod1), with tangents               adapters/blender/lod.py
//   materials                 roofing, wear and palette: the kit's textured materials          adapters/blender/outpost_house.py
//   proxies                   every module's box proxies in the house's frame                   TypeScript
//   far-geometry              the plan's lod2/lod3 cards and block impostor, untextured         adapters/blender/outpost_house.py
//   chain                     the kit-lod-chain-v1 chain, silhouettes measured untextured       adapters/blender/lod_silhouette.py
//   far-bake                  the far and impostor pages, baked from the dressed modules        adapters/blender/outpost_house.py
//   assembly.<level>          lod0, lod1, lod2, lod3 and the impostor, given their materials    TypeScript (glTF-Transform)
//   descriptor                the house's composition, levels, chain, proxies and budgets       TypeScript
//
// A material edit (roofing, wear, palette) runs the materials, the bake, the assemblies and the descriptor; the plan,
// every module and level, the far geometry, the proxies and the chain are reused, never rebuilt. A structural edit runs
// the plan and everything downstream of it, but reuses every module the new plan still uses (a module does not depend
// on where it stands) and the materials. Every step is an asset operation (src/outpost-house-recipe.ts's
// OUTPOST_HOUSE_OPERATIONS), so workflow-editor offers the same steps as nodes.
import path from "node:path";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { Document, Logger, NodeIO, type Material, type Node } from "@gltf-transform/core";
import { cloneDocument, copyToDocument, prune, unpartition } from "@gltf-transform/functions";
import { resolveAssetObject, storeAssetObject, type AssetOperationRunContext, type AssetOperationRunRegistration } from "../src/asset-store.js";
import { blenderScriptSpec, type BlenderSpecInput } from "../src/blender-script-spec.js";
import { readAuthoredBlenderSource, readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { buildComponents, type ComponentBuildOptions, type ComponentStage } from "../src/component-builds.js";
import { generateAsset } from "../src/core.js";
import { executeGltfProductionImportOperation } from "../src/gltf-production-operations.js";
import { sha256Bytes } from "../src/hash.js";
import { documentBounds, round, single, triangles } from "../src/kit-bundle.js";
import { checkLodChain, checkLodChainDocuments, lodChain, type LodChain, type LodLevelName } from "../src/kit-lod-policy.js";
import { measureLodSilhouettes } from "../src/kit-lod-silhouette.js";
import { generateLodLevel } from "../src/lod-recipe.js";
import { createAssetRef, type AssetOperationResult, type AssetRef, type CanonicalJsonObject } from "../src/operations.js";
import {
  OUTPOST_HOUSE_FAMILY, OUTPOST_HOUSE_OPERATIONS, componentParameters, houseCollisionProxies, outpostHouseMaterials, planOutpostHouse, resolveOutpostHouse,
  validateOutpostHouseManifest, type CollisionProxy, type OutpostHouseManifest, type OutpostHousePlan, type OutpostHouseRequest,
} from "../src/outpost-house-recipe.js";
import { OUTPOST_GEOMETRY, OUTPOST_LOD1_RATIO, OUTPOST_LOD_DISTANCES, OUTPOST_ROOF_PARTS, composeDocument, withTangents } from "./build-outpost-kit.ts";

export const HOUSE_COMPONENT_RECIPE = OUTPOST_HOUSE_FAMILY;
/** Bump when a stage's semantics change beyond its sources' hashes. */
export const HOUSE_COMPONENTS_VERSION = 1;
export const HOUSE_LEVELS = ["lod0", "lod1", "lod2", "lod3", "impostor"] as const;
export type HouseLevel = (typeof HOUSE_LEVELS)[number];
/** Per-house budgets at the Greyhaven camera (12 m, 0.42 rad, 50°): the kit's layouts measure 8–10k triangles at LOD0. */
export const HOUSE_BUDGETS = { lod0Triangles: 12_000, materials: 8, textureEdge: 512, impostorTriangles: 32 } as const;

const MANIFEST_URL = new URL("../assets/recipes/outpost-house.json", import.meta.url);
const SELF_URL = new URL(import.meta.url);
const RECIPE_URL = new URL("../src/outpost-house-recipe.ts", import.meta.url);

export async function readOutpostHouseManifest(): Promise<OutpostHouseManifest> {
  return validateOutpostHouseManifest(JSON.parse(await readFile(MANIFEST_URL, "utf8")));
}

type Source = { bytes: Uint8Array; sha256: string };
type Sources = {
  house: Source & { blenderVersion: string }; floor: Source; outpost: Source; common: Source; kit: Source; lod: Source; silhouette: Source;
  code: { recipe: string; components: string };
};
let loaded: { stamp: string; sources: Promise<Sources> } | undefined;
let codeLoaded: Promise<Sources["code"]> | undefined;
/** The files `houseSources` reads; an edit to one (the recipe server running, #1067) reads them again. */
const SOURCE_FILES = ["adapters/blender/outpost_house.py", "adapters/blender/outpost_floor.py", "adapters/blender/outpost.py", "adapters/blender/kit_common.py", "adapters/blender/lod.py",
  "adapters/blender/lod_silhouette.py", "adapters/blender/release.json", OUTPOST_GEOMETRY].map((file) => new URL(`../${file}`, import.meta.url));
/** The TypeScript stages' code identity: the family module and this script, as this process loaded them. Needs no Blender and no LFS payload. */
export function houseCode(): Promise<Sources["code"]> {
  codeLoaded ??= (async () => ({ recipe: sha256Bytes(await readFile(RECIPE_URL)), components: sha256Bytes(await readFile(SELF_URL)) }))();
  return codeLoaded;
}
/** Every source a stage reads, hashed once until one of them changes on disk: the recipes, the kit's geometry and this TypeScript. */
export async function houseSources(): Promise<Sources> {
  const stamp = (await Promise.all(SOURCE_FILES.map((file) => stat(file).then((s) => `${s.size}:${s.mtimeMs}`, () => "missing")))).join("|");
  if (loaded?.stamp !== stamp) {
    loaded = {
      stamp, sources: (async () => {
        const [house, floor, outpost, common, lod, silhouette, kit] = await Promise.all([
          readBlenderRecipeSource("outpost_house.py"), readBlenderRecipeSource("outpost_floor.py"), readBlenderRecipeSource("outpost.py"), readBlenderRecipeSource("kit_common.py"),
          readBlenderRecipeSource("lod.py"), readBlenderRecipeSource("lod_silhouette.py"), readAuthoredBlenderSource(OUTPOST_GEOMETRY),
        ]);
        return { house, floor, outpost, common, kit, lod, silhouette, code: await houseCode() };
      })(),
    };
  }
  return loaded.sources;
}

const io = () => new NodeIO().setLogger(new Logger(Logger.Verbosity.WARN));
const readDocument = async (root: string, ref: AssetRef) => io().readBinary(new Uint8Array(await resolveAssetObject(root, ref)));
const readJson = async <T>(root: string, ref: AssetRef): Promise<T> => JSON.parse(Buffer.from(await resolveAssetObject(root, ref)).toString("utf8")) as T;
const storeJson = async (root: string, kind: string, value: unknown, metadata: CanonicalJsonObject = {}) =>
  (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(value as never)}\n`), kind, mediaType: "application/json", metadata: { recipe: HOUSE_COMPONENT_RECIPE, ...metadata } })).asset;
const storeGlb = async (root: string, kind: string, bytes: Uint8Array, metadata: CanonicalJsonObject) =>
  (await storeAssetObject(root, { bytes, kind, mediaType: "model/gltf-binary", metadata: { recipe: HOUSE_COMPONENT_RECIPE, ...metadata } })).asset;
const refs = (value: unknown): AssetRef[] => (Array.isArray(value) ? value : value === undefined ? [] : [value]).map((ref) => createAssetRef(ref));
const partOf = (key: string) => key.slice("outpost.kit.".length);

// ---------------------------------------------------------------------------------------------------- Blender stages

type BlenderComponent = "module" | "materials" | "far-geometry" | "far-bake";
const KIT_GEOMETRY: Record<BlenderComponent, boolean> = { module: true, materials: false, "far-geometry": true, "far-bake": true };
const INPUT_FILES: Record<string, string> = { plan: "plan.json", far: "far.glb", materials: "materials.glb" };

/** One outpost_house.py run in a workspace named by its operation cache key; the GLB it writes, stored. */
async function runBlenderComponent(root: string, component: BlenderComponent, args: CanonicalJsonObject, inputs: Record<string, AssetRef>,
  run: AssetOperationRunContext | undefined, store: { kind: string; metadata: (observations: Record<string, any>) => CanonicalJsonObject }): Promise<AssetOperationResult> {
  const s = await houseSources();
  const workspace = path.join(root, "work", "outpost-house", run?.cacheKey ?? `${component}-${sha256Bytes(Buffer.from(canonicalJson(args))).slice(0, 16)}`);
  await mkdir(workspace, { recursive: true });
  const files: Record<string, Source> = { "outpost_house.py": s.house, "outpost.py": s.outpost, "kit_common.py": s.common, ...(KIT_GEOMETRY[component] ? { "outpost-kit.blend": s.kit } : {}) };
  const declared: Record<string, BlenderSpecInput> = {
    outpost: { path: "outpost.py", sha256: s.outpost.sha256 }, common: { path: "kit_common.py", sha256: s.common.sha256 },
    ...(KIT_GEOMETRY[component] ? { kit: { path: "outpost-kit.blend", sha256: s.kit.sha256 } } : {}),
  };
  if (component === "module" && args.part === "floor-tile") {
    files["outpost_floor.py"] = s.floor;
    declared.floor = { path: "outpost_floor.py", sha256: s.floor.sha256 };
  }
  for (const [name, file] of Object.entries(files)) await writeFile(path.join(workspace, name), file.bytes);
  for (const [port, ref] of Object.entries(inputs)) {
    const file = INPUT_FILES[port]!;
    await writeFile(path.join(workspace, file), await resolveAssetObject(root, ref));
    declared[port] = { path: file, sha256: ref.sha256 };
  }
  const spec = blenderScriptSpec({
    assetId: `outpost-house.${component}`, inputs: { script: { path: "outpost_house.py", sha256: s.house.sha256 }, ...declared },
    blenderVersion: s.house.blenderVersion, arguments: { schemaVersion: 1, component, ...args }, output: "out.glb",
  });
  const specPath = path.join(workspace, "asset.json");
  await writeFile(specPath, `${canonicalJson(spec)}\n`);
  const generated = await generateAsset(specPath);
  const bytes = await readFile(path.join(workspace, "out.glb"));
  const observations = (generated.receipt.observations as Record<string, any>).script as Record<string, any>;
  const output = await storeGlb(root, store.kind, bytes, { component, ...store.metadata(observations) });
  return { outputs: { output }, observations: { ...observations, blender: generated.cache.status === "miss" ? "ran" : "generation-cache" } as CanonicalJsonObject };
}

/** What a module's AssetRef carries for the stages that read it: its part, size and the kit's observations. */
const MODULE_EXTRAS = ["collisionProxies", "module", "window", "doorway", "mount", "hinge", "leafBounds", "roof", "span", "smoke"] as const;

// ---------------------------------------------------------------------------------------------------- assembly

const translationOf = (item: { translation: number[] }) => item.translation as [number, number, number];
const yawQuaternion = (degrees: number): [number, number, number, number] => {
  const half = (degrees * Math.PI) / 360;
  return [0, round(Math.sin(half)), 0, round(Math.cos(half))];
};

/** `node` and its subtree re-created in the same document: each node a mesh of its own (so every count of a level is what it
 * draws), whose primitives and accessors stay shared with every other item of the module (the file stores them once). */
function instantiate(document: Document, node: Node, name = node.getName(), shareMesh = false): Node {
  const copy = document.createNode(name).setTranslation(node.getTranslation()).setRotation(node.getRotation()).setScale(node.getScale());
  const mesh = node.getMesh();
  if (mesh) copy.setMesh(shareMesh ? mesh : mesh.clone());
  for (const child of node.listChildren()) copy.addChild(instantiate(document, child, child.getName(), shareMesh));
  return copy;
}

/** Copy `source`'s materials into `target`, by name; `outpost-shingle` and `outpost-slate` both answer to the roofing. */
function libraryMaterials(target: Document, source: Document) {
  const map = copyToDocument(target, source, source.getRoot().listMaterials());
  const byName = new Map<string, Material>();
  for (const material of source.getRoot().listMaterials()) byName.set(material.getName(), map.get(material) as Material);
  return byName;
}

/**
 * Bind every primitive's placeholder `outpost-<material>` to the library's textured material of that name; the
 * modules' shingle answers to the roofing. A placeholder the library lacks fails: no untextured face ships.
 */
function bindMaterials(document: Document, library: Map<string, Material>) {
  const roof = library.get("outpost-slate") ?? library.get("outpost-shingle");
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const name = primitive.getMaterial()?.getName() ?? "(none)";
    const bound = name === "outpost-shingle" ? roof : library.get(name);
    if (!bound || !library.has(bound.getName())) throw new Error(`${mesh.getName()}: no material for placeholder ${name} in the library`);
    primitive.setMaterial(bound);
  }
}

/** Scene roots of `document` by name. */
const roots = (document: Document) => new Map(document.getRoot().listScenes()[0]!.listChildren().map((node) => [node.getName(), node]));

/** The level each item draws at `level`: its own, or its last one (the door and corner have no lod3 card). */
export function itemLevels(plan: OutpostHousePlan, cards: { part: string; level: string }[]): Record<"lod1" | "lod2" | "lod3", HouseLevel[]> {
  const has = new Set(cards.map((card) => `${card.part}|${card.level}`));
  const at = (part: string, level: "lod1" | "lod2" | "lod3"): HouseLevel => level === "lod3" && !has.has(`${part}|lod3`) ? "lod2" : level;
  return Object.fromEntries((["lod1", "lod2", "lod3"] as const).map((level) => [level, plan.items.map((item) => at(partOf(item.key), level))])) as Record<"lod1" | "lod2" | "lod3", HouseLevel[]>;
}

/**
 * One level of the house as a glTF document: every item placed by the plan (`<index>.<part>` nodes under one root
 * `outpost.house`), each module's or card's mesh stored once and shared by its items, the materials bound.
 */
async function assembleLevel(root: string, level: HouseLevel, plan: OutpostHousePlan, inputs: { modules: AssetRef[]; far?: AssetRef; materials: AssetRef; pages?: AssetRef }) {
  const target = new Document().setLogger(new Logger(Logger.Verbosity.WARN));
  target.createBuffer();
  const scene = target.createScene("outpost.house");
  const house = target.createNode("outpost.house");
  scene.addChild(house);
  const library = libraryMaterials(target, await readDocument(root, inputs.materials));
  if (inputs.pages) for (const [name, material] of libraryMaterials(target, await readDocument(root, inputs.pages))) library.set(name, material);
  const prototypes = new Map<string, Node>();
  const copyRoot = (source: Document, node: Node, key: string) => {
    const map = copyToDocument(target, source, [node]);
    const copy = map.get(node) as Node;
    prototypes.set(key, copy);
    return copy;
  };
  if (level === "impostor") {
    const far = await readDocument(root, inputs.far!);
    house.addChild(instantiate(target, copyRoot(far, roots(far).get("impostor")!, "impostor"), "impostor"));
  } else if (level === "lod0" || level === "lod1") {
    for (const ref of inputs.modules) {
      const document = await readDocument(root, ref);
      const part = String(ref.metadata.part);
      if (part === "floor-tile") {
        // Soot is an untextured joint backing. Hundreds of repeated instances
        // otherwise emit redundant UV/tangent diagnostics in glTF validation.
        for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
          if (primitive.getMaterial()?.getName() === "outpost-soot") {
            primitive.setAttribute("TANGENT", null).setAttribute("TEXCOORD_0", null);
          }
        }
      }
      copyRoot(document, roots(document).get(`outpost.${part}`)!, part);
    }
    plan.items.forEach((item, index) => {
      const proto = prototypes.get(partOf(item.key));
      if (!proto) throw new Error(`no ${level} module for ${item.key}`);
      house.addChild(instantiate(target, proto, `${String(index).padStart(2, "0")}.${partOf(item.key)}`).setTranslation(translationOf(item)).setRotation(yawQuaternion(item.yawDegrees)).setScale(item.scale ?? [1, 1, 1]));
    });
    if (plan.floor) {
      const proto = prototypes.get("floor-tile");
      if (!proto) throw new Error(`no ${level} floor tile`);
      plan.floor.tiles.forEach((tile, index) => {
        house.addChild(instantiate(target, proto, `floor.${index}`, true).setTranslation(tile.translation as [number, number, number]).setScale(tile.scale));
      });
    }
  } else {
    const far = await readDocument(root, inputs.far!);
    const levels = itemLevels(plan, (far.getRoot().listScenes()[0]!.listChildren().map((n) => n.getName()).filter((n) => n.startsWith("far|"))
      .map((n) => ({ part: n.split("|")[1]!, level: n.split("|")[2]! }))))[level];
    const byName = roots(far);
    plan.items.forEach((item, index) => {
      const part = partOf(item.key), own = `far|${part}|${levels[index]}`;
      const proto = prototypes.get(own) ?? (byName.has(own) ? copyRoot(far, byName.get(own)!, own) : undefined);
      if (!proto) throw new Error(`no ${levels[index]} card for ${item.key}`);
      house.addChild(instantiate(target, proto, `${String(index).padStart(2, "0")}.${part}`).setTranslation(translationOf(item)).setRotation(yawQuaternion(item.yawDegrees)).setScale(item.scale ?? [1, 1, 1]));
    });
  }
  for (const proto of prototypes.values()) for (const node of [proto, ...proto.listChildren().flatMap(function walk(n: Node): Node[] { return [n, ...n.listChildren().flatMap(walk)]; })]) node.dispose();
  const placeholders = new Set(target.getRoot().listMaterials().filter((material) => ![...library.values()].includes(material)));
  bindMaterials(target, library);
  for (const material of placeholders) material.dispose();
  // lod0 and lod1 modules carry their tangents already (the export, the module-lod stage); the cards get theirs here.
  if (level !== "lod0" && level !== "lod1") await withTangents(target);
  // One buffer, and nothing the copies, the bindings or the tangents left unused (an orphan accessor has no buffer).
  await target.transform(prune({ keepLeaves: true, keepAttributes: true }), unpartition());
  const unbuffered = target.getRoot().listAccessors().filter((accessor) => !accessor.getBuffer());
  if (unbuffered.length) throw new Error(`${level}: ${unbuffered.length} accessors in use have no buffer`);
  return target;
}

// ---------------------------------------------------------------------------------------------------- the chain

/** A copy of `far` holding only the scene root `name`. */
async function farPart(far: Document, name: string) {
  const own = cloneDocument(far).setLogger(new Logger(Logger.Verbosity.WARN));
  for (const scene of own.getRoot().listScenes()) for (const node of scene.listChildren()) if (node.getName() !== name) node.dispose();
  await own.transform(prune());
  return own;
}

/**
 * The house's kit-lod-chain-v1 chain (docs/levels-of-detail.md#kit-lod-policy), as the kit measures its layouts': each
 * level the untextured composition of its items' levels, the impostor last, the switches at OUTPOST_LOD_DISTANCES, the
 * silhouettes measured by lod_silhouette.py. A chain that misses the policy fails the build.
 */
async function measureChain(root: string, plan: OutpostHousePlan, inputs: { modules: AssetRef[]; lod1: AssetRef[]; far: AssetRef }, workspace: string) {
  const byPart = async (list: AssetRef[]) => new Map(await Promise.all(list.map(async (ref) => [String(ref.metadata.part), await readDocument(root, ref)] as const)));
  const lod0 = await byPart(inputs.modules), lod1 = await byPart(inputs.lod1);
  const far = await readDocument(root, inputs.far);
  const cardNames = far.getRoot().listScenes()[0]!.listChildren().map((n) => n.getName()).filter((n) => n.startsWith("far|"));
  const levels = itemLevels(plan, cardNames.map((n) => ({ part: n.split("|")[1]!, level: n.split("|")[2]! })));
  const cards = new Map(await Promise.all(cardNames.map(async (name) => [name, await farPart(far, name)] as const)));
  const compose = (pick: (part: string, index: number) => Document, floor?: Document) => composeDocument([
    ...plan.items.map((item, index) => ({ document: pick(partOf(item.key), index), translation: item.translation, yawDegrees: item.yawDegrees, scale: item.scale })),
    ...(floor ? (plan.floor?.tiles ?? []).map((tile) => ({ document: floor, translation: tile.translation, yawDegrees: 0, scale: tile.scale })) : []),
  ]);
  const documents: Record<string, Document> = {
    default: compose((part) => lod0.get(part)!, lod0.get("floor-tile")),
    lod1: compose((part) => lod1.get(part)!, lod1.get("floor-tile")),
    lod2: compose((part, index) => cards.get(`far|${part}|${levels.lod2[index]}`)!),
    lod3: compose((part, index) => cards.get(`far|${part}|${levels.lod3[index]}`)!),
    impostor: await farPart(far, "impostor"),
  };
  const bytes: Record<string, Uint8Array> = {};
  for (const [variant, document] of Object.entries(documents)) bytes[variant] = await new NodeIO().writeBinary(document);
  const chainLevels = HOUSE_LEVELS.map((level, index) => ({
    level: level as LodLevelName, variant: level === "lod0" ? "default" : level, triangles: triangles(documents[level === "lod0" ? "default" : level]!),
    distance: index === HOUSE_LEVELS.length - 1 ? null : OUTPOST_LOD_DISTANCES[index]!,
  }));
  const measured = await measureLodSilhouettes(lodChain({ bounds: documentBounds(documents.default!), coverage: "solid", levels: chainLevels }), bytes, {
    workspace, assetId: "outpost-house.chain",
  });
  const problems = [...checkLodChain(measured.chain, { impostor: "required" }), ...checkLodChainDocuments(measured.chain, documents)];
  if (problems.length) throw new Error(`the house's LOD chain misses the kit LOD policy:\n${problems.join("\n")}`);
  const chain: LodChain = { ...measured.chain, boundingSphere: { center: measured.chain.boundingSphere.center.map(round), radius: round(measured.chain.boundingSphere.radius) } };
  return { schema: "outpost-house-chain-v1", lodChain: chain, itemLevels: levels, silhouettes: measured.observations };
}

// ---------------------------------------------------------------------------------------------------- the stages

const implementation = (backend: string, extra: Record<string, string> = {}) => {
  return { id: "asset-tooling.outpost-house-components", version: String(HOUSE_COMPONENTS_VERSION), backend, ...extra } as CanonicalJsonObject & { [key: string]: string };
};

const reg = (descriptor: (typeof OUTPOST_HOUSE_OPERATIONS)[keyof typeof OUTPOST_HOUSE_OPERATIONS], impl: CanonicalJsonObject,
  execute: AssetOperationRunRegistration["execute"]): AssetOperationRunRegistration => ({ descriptor, implementation: impl as never, execute });

/**
 * The plan's registration: pure TypeScript, so a workflow (or a test) runs it with no Blender and no LFS payload. Its
 * parameters are the plan-owned values and seed groups; they are checked against the manifest's descriptors again.
 */
export async function outpostHousePlanRegistration(sourceManifest?: OutpostHouseManifest): Promise<AssetOperationRunRegistration> {
  const code = await houseCode();
  // Capture exactly the manifest used for planning. Material-only edits must not invalidate the structural plan.
  const manifest = structuredClone(sourceManifest ?? await readOutpostHouseManifest());
  const planContract = sha256Bytes(Buffer.from(canonicalJson({
    version: manifest.version,
    parameters: manifest.parameters.filter((spec) => spec.component === "plan"),
    seedGroups: manifest.seedGroups.filter((group) => group.components.includes("plan")),
  })));
  return reg(OUTPOST_HOUSE_OPERATIONS.plan, implementation("bun", { recipe: code.recipe, components: code.components, planContract }), async (root, invocation) => {
    const { version = manifest.version, params, seeds } = invocation.parameters as { version?: number; params: Record<string, unknown>; seeds: Record<string, number> };
    if (version !== manifest.version) throw new Error(`outpost house plan: version must match the recipe version ${manifest.version}`);
    if (!params || typeof params !== "object" || Array.isArray(params) || !seeds || typeof seeds !== "object" || Array.isArray(seeds)) {
      throw new Error("outpost house plan: params and seeds must be objects");
    }
    for (const key of Object.keys(invocation.parameters)) if (!["version", "params", "seeds"].includes(key)) throw new Error(`outpost house plan: unknown parameter '${key}'`);
    for (const key of Object.keys(params)) if (manifest.parameters.find((spec) => spec.key === key)?.component !== "plan") throw new Error(`the plan does not read '${key}'`);
    const plan = planOutpostHouse(manifest, resolveOutpostHouse(manifest, { set: params, seeds }));
    return { outputs: { output: await storeJson(root, "outpost-house-plan", plan, { component: "plan" }) }, observations: { items: plan.items.length, parts: plan.parts.length } };
  });
}

async function registrations(manifest?: OutpostHouseManifest) {
  const s = await houseSources();
  const blender = implementation("external.blender.script@1", {
    blenderVersion: s.house.blenderVersion, script: s.house.sha256, floor: s.floor.sha256, outpost: s.outpost.sha256, common: s.common.sha256, kit: s.kit.sha256,
  });
  const materialsImplementation = { ...blender };
  delete materialsImplementation.kit;
  const bun = implementation("bun", { recipe: s.code.recipe, components: s.code.components });
  return {
    plan: await outpostHousePlanRegistration(manifest),
    module: reg(OUTPOST_HOUSE_OPERATIONS.module, blender, (root, invocation, _context, run) => runBlenderComponent(root, "module", { part: String(invocation.parameters.part) }, {}, run, {
      kind: "outpost-module",
      metadata: (o) => ({ part: o.part, level: "lod0", triangles: o.triangleCount, bounds: o.bounds, ...Object.fromEntries(MODULE_EXTRAS.filter((key) => o[key] !== undefined).map((key) => [key, o[key]])) }),
    })),
    moduleLod: reg(OUTPOST_HOUSE_OPERATIONS.moduleLod, implementation("external.blender.script@1", { blenderVersion: s.house.blenderVersion, lod: s.lod.sha256 }),
      async (root, invocation) => {
        const source = createAssetRef(invocation.inputs.source);
        const part = String(source.metadata.part);
        const lod = await generateLodLevel(root, source, Number(invocation.parameters.ratio), `outpost-house.${part}`);
        const document = await withTangents((await readDocument(root, lod.glb)));
        const output = await storeGlb(root, "outpost-module", await new NodeIO().writeBinary(document), { component: "module-lod", part, level: "lod1", triangles: triangles(document) });
        return { outputs: { output }, observations: { part, triangles: triangles(document), generated: { modules: 0, textures: 0, bakes: 0, collapses: 1 } } };
      }),
    materials: reg(OUTPOST_HOUSE_OPERATIONS.materials, materialsImplementation, (root, invocation, _context, run) => runBlenderComponent(root, "materials", invocation.parameters as CanonicalJsonObject, {}, run, {
      kind: "outpost-material-library", metadata: (o) => ({ roof: o.roof, wear: o.wear, palette: o.palette, materials: o.materials }),
    })),
    proxies: reg(OUTPOST_HOUSE_OPERATIONS.proxies, bun, async (root, invocation) => {
      const plan = await readJson<OutpostHousePlan>(root, createAssetRef(invocation.inputs.plan));
      const own = Object.fromEntries(refs(invocation.inputs.modules).map((ref) => [String(ref.metadata.part), ref.metadata.collisionProxies as unknown as CollisionProxy[]]));
      const proxies = houseCollisionProxies(plan, own);
      for (const [index, tile] of (plan.floor?.tiles ?? []).entries()) proxies.push({
        item: plan.items.length + index, key: "outpost.kit.floor-tile", name: "floor", tag: "floor",
        center: [tile.translation[0]!, 0.005, tile.translation[2]!], size: [tile.scale[0], 0.03, tile.scale[2]],
      });
      return { outputs: { output: await storeJson(root, "collision-proxies", { schema: "outpost-house-proxies-v1", proxies }, { component: "proxies" }) }, observations: { proxies: proxies.length } };
    }),
    farGeometry: reg(OUTPOST_HOUSE_OPERATIONS.farGeometry, blender, (root, invocation, _context, run) => runBlenderComponent(root, "far-geometry", {}, { plan: createAssetRef(invocation.inputs.plan) }, run, {
      kind: "outpost-far-geometry", metadata: (o) => ({ cards: o.cards, impostor: o.impostor }),
    })),
    chain: reg(OUTPOST_HOUSE_OPERATIONS.chain, { ...bun, silhouette: s.silhouette.sha256 }, async (root, invocation, _context, run) => {
      const plan = await readJson<OutpostHousePlan>(root, createAssetRef(invocation.inputs.plan));
      const chain = await measureChain(root, plan, { modules: refs(invocation.inputs.modules), lod1: refs(invocation.inputs.lod1), far: createAssetRef(invocation.inputs.far) },
        path.join(root, "work", "outpost-house", run?.cacheKey ?? `chain-${Date.now()}`, "silhouettes"));
      return { outputs: { output: await storeJson(root, "lod-chain", chain, { component: "chain" }) }, observations: { levels: chain.lodChain.levels.map((l) => ({ level: l.level, triangles: l.triangles, iou: l.silhouette?.iou ?? null })) } as never };
    }),
    farBake: reg(OUTPOST_HOUSE_OPERATIONS.farBake, blender, (root, invocation, _context, run) => runBlenderComponent(root, "far-bake", {}, {
      plan: createAssetRef(invocation.inputs.plan), far: createAssetRef(invocation.inputs.far), materials: createAssetRef(invocation.inputs.materials),
    }, run, { kind: "outpost-material-library", metadata: (o) => ({ roof: o.roof, pages: o.pages }) })),
    assembly: reg(OUTPOST_HOUSE_OPERATIONS.assembly, bun, async (root, invocation) => {
      const level = invocation.parameters.level as HouseLevel;
      if (!HOUSE_LEVELS.includes(level)) throw new Error(`unknown outpost house level '${level}'`);
      const planRef = createAssetRef(invocation.inputs.plan);
      const materials = createAssetRef(invocation.inputs.materials);
      const plan = await readJson<OutpostHousePlan>(root, planRef);
      const document = await assembleLevel(root, level, plan, {
        modules: refs(invocation.inputs.modules), materials,
        ...(invocation.inputs.far ? { far: createAssetRef(invocation.inputs.far) } : {}), ...(invocation.inputs.pages ? { pages: createAssetRef(invocation.inputs.pages) } : {}),
      });
      const stored = await storeGlb(root, "mesh", await new NodeIO().writeBinary(document), { component: "assembly", level });
      const imported = single(await executeGltfProductionImportOperation(root, { inputs: { source: stored }, parameters: { policy: { allowedValidatorWarnings: [] } } }));
      // The generic scene import describes the scene format, not which house level this operation assembled.
      const output = createAssetRef({ ...imported, metadata: { ...imported.metadata,
        outpostHouseLevel: level, outpostHousePlanSha256: planRef.sha256, outpostHouseMaterialsSha256: materials.sha256,
      } });
      return { outputs: { output }, observations: { level, triangles: triangles(document), materials: document.getRoot().listMaterials().map((m) => m.getName()).sort(), nodes: plan.items.length } };
    }),
    descriptor: reg(OUTPOST_HOUSE_OPERATIONS.descriptor, bun, async (root, invocation) => {
      const planRef = createAssetRef(invocation.inputs.plan);
      const selectedLevels = orderHouseLevelRefs(planRef, refs(invocation.inputs.levels));
      const plan = await readJson<OutpostHousePlan>(root, planRef);
      const chain = await readJson<Awaited<ReturnType<typeof measureChain>>>(root, createAssetRef(invocation.inputs.chain));
      const { proxies } = await readJson<{ proxies: unknown[] }>(root, createAssetRef(invocation.inputs.proxies));
      const levels = await Promise.all(selectedLevels.map(async ({ level, ref }) => {
        const document = await readDocument(root, ref);
        const measured = chain.lodChain.levels.find((entry) => entry.level === level);
        if (!measured || measured.triangles !== triangles(document)) throw new Error(`outpost house ${level}: triangle count does not match the measured LOD chain`);
        return { level, document };
      }));
      const { key, materials } = invocation.parameters as { key: string; materials: { roof: string } };
      const entry = houseDescriptorEntry(key, plan, chain, proxies, levels, materials as never);
      return { outputs: { output: await storeJson(root, "outpost-house-descriptor", entry, { component: "descriptor", key }) }, observations: { budgets: entry.budgets } as never };
    }),
  };
}

/**
 * A house descriptor consumes the five identified assemblies of one plan and material set.
 * Input order is not a LOD identity; use the assembly's own metadata and canonical level order.
 */
export function orderHouseLevelRefs(plan: AssetRef, levels: readonly AssetRef[]): { level: HouseLevel; ref: AssetRef }[] {
  const byLevel = new Map<HouseLevel, AssetRef>();
  let materialHash: string | undefined;
  for (const ref of levels) {
    const level = ref.metadata.outpostHouseLevel as HouseLevel;
    if (!HOUSE_LEVELS.includes(level)) throw new Error("outpost house descriptor: scene has no valid assembled LOD identity");
    if (byLevel.has(level)) throw new Error(`outpost house descriptor: duplicate level '${level}'`);
    if (ref.metadata.outpostHousePlanSha256 !== plan.sha256) throw new Error(`outpost house descriptor: ${level} was assembled for another plan`);
    const hash = ref.metadata.outpostHouseMaterialsSha256;
    if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) throw new Error(`outpost house descriptor: ${level} has no material identity`);
    if (materialHash !== undefined && materialHash !== hash) throw new Error(`outpost house descriptor: ${level} belongs to another material set`);
    materialHash = hash;
    byLevel.set(level, ref);
  }
  return HOUSE_LEVELS.map((level) => {
    const ref = byLevel.get(level);
    if (!ref) throw new Error(`outpost house descriptor: missing level '${level}'`);
    return { level, ref };
  });
}

/** The descriptor entry of one house: its composition as the kit's descriptor states one, its levels, chain, proxies and budgets. */
export function houseDescriptorEntry(key: string, plan: OutpostHousePlan, chain: { lodChain: LodChain; itemLevels: Record<string, string[]> }, proxies: unknown[],
  levels: { level: HouseLevel; document: Document }[], materials: ReturnType<typeof outpostHouseMaterials>) {
  const roofVariant = materials.roof === "slate" ? "slate" : "default";
  const lod0 = levels[0]!.document;
  const images = lod0.getRoot().listTextures().map((texture) => texture.getSize()?.[0] ?? 0);
  const budgets = {
    lod0Triangles: { value: triangles(lod0), max: HOUSE_BUDGETS.lod0Triangles },
    materials: { value: lod0.getRoot().listMaterials().length, max: HOUSE_BUDGETS.materials },
    textureEdge: { value: Math.max(0, ...images), max: HOUSE_BUDGETS.textureEdge },
    impostorTriangles: { value: triangles(levels[4]!.document), max: HOUSE_BUDGETS.impostorTriangles },
  };
  for (const [name, { value, max }] of Object.entries(budgets)) if (value > max) throw new Error(`${key}: ${name} ${value} exceeds the house budget ${max}`);
  return {
    key, category: "house", family: OUTPOST_HOUSE_FAMILY, roofline: plan.roofline, footprint: plan.footprint, frame: plan.frame, elevations: plan.elevations,
    chimney: plan.chimney, doorway: plan.doorway, partition: plan.partition, ...(plan.floor ? { floor: plan.floor } : {}),
    items: plan.items.map((item) => ({ ...item, variant: OUTPOST_ROOF_PARTS.includes(partOf(item.key) as never) ? roofVariant : "default" })),
    foundations: plan.foundations, steps: plan.steps, materials,
    levels: levels.map(({ level, document }) => ({ level, variant: level === "lod0" ? "default" : level, triangles: triangles(document),
      materials: document.getRoot().listMaterials().map((m) => m.getName()).sort(), bounds: documentBounds(document) })),
    lodChain: chain.lodChain, itemLevels: chain.itemLevels, collisionProxies: proxies, budgets,
  };
}

/** The component stages of one house, in dependency order. Their ids are stable: `module.<part>` is keyed by part. */
export async function outpostHouseStages(request: OutpostHouseRequest & { key?: string }, manifest?: OutpostHouseManifest): Promise<ComponentStage[]> {
  manifest ??= await readOutpostHouseManifest();
  const resolved = resolveOutpostHouse(manifest, request);
  const plan = planOutpostHouse(manifest, resolved);
  const r = await registrations(manifest);
  const structure = componentParameters(manifest, resolved, "plan");
  const materials = outpostHouseMaterials(manifest, resolved);
  const key = request.key ?? `outpost.house.${request.variant ?? "custom"}`;
  const parts = [...plan.parts, ...(plan.floor ? ["floor-tile"] : [])];
  const modules = parts.map((part) => `module.${part}`), lod1 = parts.map((part) => `lod1.${part}`);
  const stage = (id: string, registration: AssetOperationRunRegistration, parameters: CanonicalJsonObject, inputs: ComponentStage["inputs"] = {},
    elements?: (result: AssetOperationResult) => number): ComponentStage => ({ id, registration, parameters, inputs, ...(elements ? { elements } : {}) });
  const count = (field: string) => (result: AssetOperationResult) => Number((result.observations as Record<string, unknown>)[field] ?? 0);
  return [
    stage("plan", r.plan, { version: manifest.version, params: structure.params as CanonicalJsonObject, seeds: structure.seeds as CanonicalJsonObject }, {}, count("items")),
    ...parts.map((part) => stage(`module.${part}`, r.module, { part }, {}, count("triangleCount"))),
    ...parts.map((part) => stage(`lod1.${part}`, r.moduleLod, { ratio: OUTPOST_LOD1_RATIO }, { source: `module.${part}` }, count("triangles"))),
    stage("materials", r.materials, materials as unknown as CanonicalJsonObject, {}, (result) => ((result.observations as { images?: unknown[] }).images ?? []).length),
    stage("proxies", r.proxies, {}, { plan: "plan", modules }, count("proxies")),
    stage("far-geometry", r.farGeometry, {}, { plan: "plan" }, (result) => ((result.observations as { cards?: unknown[] }).cards ?? []).length + 1),
    stage("chain", r.chain, {}, { plan: "plan", modules, lod1, far: "far-geometry" }, () => HOUSE_LEVELS.length),
    stage("far-bake", r.farBake, {}, { plan: "plan", far: "far-geometry", materials: "materials" }, () => 2),
    stage("assembly.lod0", r.assembly, { level: "lod0" }, { plan: "plan", modules, materials: "materials" }, count("nodes")),
    stage("assembly.lod1", r.assembly, { level: "lod1" }, { plan: "plan", modules: lod1, materials: "materials" }, count("nodes")),
    ...(["lod2", "lod3"] as const).map((level) => stage(`assembly.${level}`, r.assembly, { level }, { plan: "plan", far: "far-geometry", materials: "materials", pages: "far-bake" }, count("nodes"))),
    stage("assembly.impostor", r.assembly, { level: "impostor" }, { plan: "plan", far: "far-geometry", materials: "materials", pages: "far-bake" }, () => 1),
    stage("descriptor", r.descriptor, { key, materials: materials as unknown as CanonicalJsonObject }, {
      plan: "plan", chain: "chain", proxies: "proxies", levels: HOUSE_LEVELS.map((level) => `assembly.${level}`),
    }),
  ];
}

/** Build one house's components under `root`, reusing unchanged ones (and keeping `preserve`d ones). */
export async function buildOutpostHouse(root: string, request: OutpostHouseRequest & { key?: string }, options?: ComponentBuildOptions) {
  return buildComponents(root, HOUSE_COMPONENT_RECIPE, await outpostHouseStages(request), options);
}

/** The workflow registrations of the family's operations, for createAssetOperationWorkflowExecutor. */
export async function outpostHouseWorkflowRegistrations() {
  return Object.values(await registrations()).map((registration) => ({ operation: registration.descriptor, execute: (root: string, invocation: never, context: never) => registration.execute(root, invocation, context) }));
}
