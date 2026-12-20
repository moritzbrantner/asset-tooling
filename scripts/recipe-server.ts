// The recipe server for the workbench (#1067, slice 3 of #1041; docs/recipe-server.md):
//
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/recipe-server.ts [--port 4175] [--work <dir>] [--workers 2]
//       [--check first|always|off] [--cold] [--page <dir>]
//
// A local server, like the Material Studio's (scripts/material-playground.ts): Bun, 127.0.0.1 only, and only its own
// page may change anything (src/local-server.ts). It lists the recipes that have parameter manifests and the
// registered operations, runs one piece or variant of a recipe with edits, seeds and pinned components through the
// generation cache and the component builds (#139), saves manifest edits, and cancels runs. Blender runs on a warm
// Blender (src/blender-warm.ts): the same external.blender.script@1 runs, byte for byte, without starting Blender for
// each. Outputs live in the server's own object store and caches under --work (.artifacts/recipe-server), never in a
// kit build's.
//
//   GET  /api/info                         the server: warm Blender, its per-recipe verdicts, runs
//   GET  /api/recipes                      the recipes with manifests: family, manifest, kit build, pieces or variants, builds
//   GET  /api/recipes/<recipe>             one recipe's parameter listing (descriptors, seed groups, components, pieces)
//   GET  /api/operations                   every registered operation with its ports and parameter schema
//   POST /api/runs                         run a piece or variant (body below); 202 with the run, or the finished run with ?wait=1
//   GET  /api/runs/<id>[?wait=<seconds>]   a run: status, stages (executed, reused, preserved), outputs, Blender steps
//   POST /api/runs/<id>/cancel             cancel a queued or running run
//   GET  /api/objects/<sha256>             a run's output (GLB, PNG, JSON) by its hash
//   PUT  /api/recipes/<recipe>/manifest    save a whole manifest, validated; 400 names the JSON path of an error
//   POST /api/recipes/<recipe>/accept      write a run request's edits (`set`, `seeds`) into its piece or variant, validated
//
// A run: { recipe, piece | variant, individual?, set?, seeds?, build?: "structure" | "lod0" | "all" | [stage ids],
// pin?: { run, components }, preserve?: { <stage>: evidence }, channel? }. A run on a channel cancels the channel's
// earlier runs (a slider drag: structure while dragging, lod0 on release). Runs execute one at a time.
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import type { runBlenderRecipe } from "../src/blender-recipe-run.js";
import { WarmBlender, installWarmBlender, withBlenderSteps, type BlenderStep, type WarmVerdicts } from "../src/blender-warm.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { MTREE_SOURCE, readMtreeArchive } from "../src/mtree.js";
import type { blenderScriptSpec } from "../src/blender-script-spec.js";
import { canonicalJson } from "../src/canonical.js";
import { createAssetCatalog } from "../src/catalog.js";
import { importAssetCatalogStorageSource } from "../src/catalog-storage.js";
import { buildComponents, type ComponentBuild, type ComponentEvidence, type ComponentStage } from "../src/component-builds.js";
import { GENERATION_CACHE_DIRECTORY_ENV, generateAsset } from "../src/core.js";
import { FENCE_WALL_MANIFEST, fenceWallParameters, validateFenceWallManifest, type FenceWallManifest } from "../src/fence-wall-recipe.js";
import { FIELD_PATH_MANIFEST, fieldPathParameters, fieldPathStages, validateFieldPathManifest, type FieldPathManifest } from "../src/field-path-tiles.js";
import { sha256Bytes, sha256Text } from "../src/hash.js";
import { LOCAL_MEDIA, crossOriginRefusal, servable, within } from "../src/local-server.js";
import type { AssetRef } from "../src/operations.js";
import { OUTPOST_HOUSE_MANIFEST, OUTPOST_HOUSE_OPERATIONS, outpostHouseParameters, validateOutpostHouseManifest, type OutpostHouseManifest } from "../src/outpost-house-recipe.js";
import { recipePieceInput, recipeParameters, resolveRecipePiece, type RecipeManifest } from "../src/recipe-manifest.js";
import { PINES_MANIFEST, PINES_SOURCES, createPineSpec, pineIndividuals, pineVariants, validatePinesManifest, type PinePiece } from "./build-greyhaven-pines.ts";
import {
  TREES_MANIFEST, TREE_INDIVIDUALS, TREE_VARIANTS, createTreeSpec, importTreeBarkSources, prepareSimulatedTree,
  readTreeRecipeInputs, treeKey, validateTreesManifest, type TreePiece,
} from "./build-greyhaven-trees.ts";
import { fenceWallStages } from "./fence-wall-components.ts";
import { TREE_COMPONENT_RECIPE, greyhavenTreeComponentStages } from "./greyhaven-tree-components.ts";
import { HOUSE_COMPONENT_RECIPE, outpostHouseStages } from "./outpost-house-components.ts";

const ROOT = path.resolve(import.meta.dir, "..");
const USAGE = "usage: bun scripts/recipe-server.ts [--port <port>] [--work <dir>] [--workers <n>] [--check first|always|off] [--cold] [--page <dir>]";
export const RECIPE_SERVER_PROTOCOL = "recipe-server-v1";

type Json = Record<string, any>;
type Spec = ReturnType<typeof blenderScriptSpec>;

/** A request's error: the JSON path of what is wrong (`$.request.set['grow.cards']`) and why. */
export class RequestError extends Error {
  constructor(readonly path: string, readonly reason: string, readonly status = 400) {
    super(`${path}: ${reason}`);
    this.name = "RequestError";
  }
}

/** The JSON path a validator's message starts with (`$.pieces.oak.params['grow.cards']: …`), and the rest. */
export function errorBody(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const parsed = /^(\$\S*): ([\s\S]*)$/.exec(message);
  return parsed ? { error: message, path: parsed[1]!, reason: parsed[2]! } : { error: message };
}

// ---------------------------------------------------------------------------------------------------- families

/** What a family's run builds: component stages, or whole levels with any shared preparation. */
export type RecipePlan =
  | { kind: "components"; recipe: string; stages: ComponentStage[]; builds: Record<string, string[]> }
  | { kind: "runs"; recipe: string; runs: LevelRun[]; prepare: (signal: AbortSignal) => Promise<BuildLevel>; builds: Record<string, string[]> };
type LevelRun = { id: string; level: number };
type BuildLevel = (run: LevelRun) => Promise<{ asset: AssetRef; observations: Json; reused: boolean }>;
/** A whole run's files and each level's spec, read when it executes. */
type RunPayload = () => Promise<{ files: Record<string, Uint8Array>; specs: Spec[] }>;

/** A run request, as posted. */
export interface RunRequest {
  recipe: string;
  piece?: string;
  variant?: string;
  individual?: number;
  set?: Record<string, unknown>;
  seeds?: Record<string, number>;
  build?: string | string[];
  pin?: { run: string; components: string[] };
  preserve?: Record<string, ComponentEvidence>;
  channel?: string;
}

/** One recipe family the server runs: its manifest, how it validates and lists it, and how a request becomes a build. */
export interface RecipeFamily {
  id: string;
  label: string;
  /** The manifest, repository-relative. */
  manifest: string;
  /** What a request names: a piece of a recipe-manifest-v1 manifest, or a variant of a family manifest. */
  target: "piece" | "variant";
  /** The kit build that reads the manifest: what a saved manifest rebuilds. */
  build: string;
  /** The named builds, beside `all`: what each is for. A piece or variant without one says so when asked for it. */
  builds: Record<string, string>;
  /** The lockable components: stage ids (a `*` stands for each part) and what they are. */
  components?: { id: string; stages: string[]; help: string }[];
  validate(value: unknown): any;
  parameters(manifest: any): Json;
  /** The ids a request may name (pieces or variants). */
  targets(manifest: any): string[];
  plan(work: string, manifest: any, request: RunRequest): Promise<RecipePlan>;
  /** The manifest with a request's edits written into its piece or variant (not yet validated). */
  accept(manifest: any, request: RunRequest): any;
}

/** A target the request must name, and that the manifest has. */
function named(request: RunRequest, field: "piece" | "variant", ids: string[], optional = false): string | undefined {
  const value = request[field];
  if (value === undefined) {
    if (optional) return undefined;
    throw new RequestError(`$.request.${field}`, `is required: one of ${ids.join(", ")}`);
  }
  if (!ids.includes(value)) throw new RequestError(`$.request.${field}`, `'${value}' is not one of ${ids.join(", ")}`);
  return value;
}

function individualOf(request: RunRequest, count: number) {
  const individual = request.individual ?? 1;
  if (!Number.isInteger(individual) || individual < 1 || individual > count) throw new RequestError("$.request.individual", `must be 1..${count}`);
  return individual;
}

function wholeLevelPlan(recipe: string, levels: number, prepare: (signal: AbortSignal) => Promise<BuildLevel>): RecipePlan {
  return {
    kind: "runs", recipe, prepare,
    runs: Array.from({ length: levels }, (_unused, level) => ({ id: `lod${level}`, level })),
    builds: { lod0: ["lod0"] },
  };
}

/** Generate in a disposable workspace while keeping the result in the server's cache and object store. */
async function runServerRecipe(work: string, { workspace, spec, files, kind = "mesh", metadata }: Parameters<typeof runBlenderRecipe>[1]) {
  await mkdir(workspace, { recursive: true });
  for (const [file, bytes] of Object.entries(files)) {
    await writeFile(path.join(workspace, file), bytes);
  }
  const specPath = path.join(workspace, "asset.json");
  await writeFile(specPath, `${canonicalJson(spec)}\n`);
  const generated = await generateAsset(specPath, { cacheDirectory: path.join(work, ".asset-tooling", "cache") });
  const bytes = await readFile(path.join(workspace, spec.output.path));
  const { asset: glb } = await storeAssetObject(work, { bytes, kind, mediaType: "model/gltf-binary", ...(metadata ? { metadata } : {}) });
  return { glb, observations: (generated.receipt.observations as Json).script as Json, reused: generated.cache.status === "hit" };
}

/** Run one Blender recipe per requested level. Read the payload when the queued run starts. */
function wholeRuns(work: string, recipe: string, key: string, levels: number, load: RunPayload): RecipePlan {
  return wholeLevelPlan(recipe, levels, async () => {
    const { files, specs } = await load();
    return async ({ id, level }) => {
      const { glb, observations, reused } = await runServerRecipe(work, {
        workspace: path.join(work, "work", "recipe-server", recipe, `${key}.${id}`), files, spec: specs[level]!,
        metadata: { recipe, run: id },
      });
      return { asset: glb, observations, reused };
    };
  });
}

/** The edited piece, as a whole run's declared `species` input; seed groups need a component build. */
function editedSpecies(manifest: RecipeManifest, piece: string, request: RunRequest) {
  if (request.seeds !== undefined) throw new RequestError("$.request.seeds", `seed groups need a component build; ${piece} is a ${manifest.pieces[piece]!.form} piece, which builds whole`);
  const resolved = resolveRecipePiece(manifest, piece, { set: request.set ?? {} });
  const bytes = recipePieceInput(resolved);
  return { bytes, sha256: sha256Bytes(bytes), resolved };
}

function acceptPiece(manifest: RecipeManifest, request: RunRequest) {
  const piece = named(request, "piece", Object.keys(manifest.pieces))!;
  if (request.seeds !== undefined) throw new RequestError("$.request.seeds", "a piece keeps its own seed; seed groups are a run's, not the manifest's");
  const next = structuredClone(manifest);
  next.pieces[piece]!.params = { ...next.pieces[piece]!.params, ...structuredClone(request.set ?? {}) };
  return next;
}

function acceptVariant(manifest: { variants: Record<string, { params: Record<string, unknown>; seeds?: Record<string, number> }> }, request: RunRequest) {
  const variant = named(request, "variant", Object.keys(manifest.variants))!;
  const next = structuredClone(manifest);
  const target = next.variants[variant]!;
  target.params = { ...target.params, ...structuredClone(request.set ?? {}) };
  if (request.seeds !== undefined) target.seeds = { ...(target.seeds ?? {}), ...request.seeds };
  return next;
}

const catalogImporter = async (work: string) => {
  const read = async (file: string) => JSON.parse(await readFile(path.join(ROOT, file), "utf8"));
  const [sources, providers, storage] = await Promise.all([read("catalog/sources.json"), read("catalog/providers.json"), read("catalog/storage.json")]);
  const catalog = createAssetCatalog({ providers: providers.providers, sources: sources.sources });
  return async (sourceId: string) => {
    const asset = (await importAssetCatalogStorageSource({ catalog, storage, sourceId, storageRoot: ROOT, objectStoreRoot: work })).asset as AssetRef;
    return new Uint8Array(await resolveAssetObject(work, asset));
  };
};

const GREYHAVEN_TREES: RecipeFamily = {
  id: "greyhaven-trees", label: "Greyhaven broadleaf trees", manifest: TREES_MANIFEST, target: "piece", build: "bun scripts/build-greyhaven-trees.ts --out <dir>",
  builds: {
    structure: "The grown skeleton alone (structure.json), while a slider drags; grown pieces only.",
    lod0: "Full detail (a GLB): skeleton, bark and foliage for grown pieces, or the level with baked wood for simulated pieces.",
  },
  validate: validateTreesManifest,
  parameters: recipeParameters,
  targets: (manifest: RecipeManifest) => Object.keys(manifest.pieces),
  async plan(work, manifest: RecipeManifest, request) {
    const piece = named(request, "piece", Object.keys(manifest.pieces))! as TreePiece;
    const individual = individualOf(request, TREE_INDIVIDUALS);
    if (manifest.forms[manifest.pieces[piece]!.form]!.componentBuild) {
      const stages = await greyhavenTreeComponentStages(work, {
        piece: piece as never, individual, manifest, ...(request.set ? { set: request.set } : {}), ...(request.seeds ? { seeds: request.seeds } : {}),
      });
      return { kind: "components", recipe: TREE_COMPONENT_RECIPE, stages, builds: { structure: ["structure"], lod0: ["assembly.lod0"] } };
    }
    const species = editedSpecies(manifest, piece, request);
    if (species.resolved.form === "simulated") {
      return wholeLevelPlan(this.id, TREE_VARIANTS.length, async (signal) => {
        const inputs = await readTreeRecipeInputs(work);
        const { buildLevel } = await prepareSimulatedTree(work, {
          piece, individual, species: species.bytes, woodTriangles: species.resolved.params["wood.triangles"], inputs,
          workspace: (variant) => path.join(work, "work", "recipe-server", this.id, `${treeKey(piece, individual)}.${variant}`),
          runRecipe: runServerRecipe, signal,
        });
        return async ({ level }) => {
          const { preview, observations, reused } = await buildLevel(level);
          return { asset: preview, observations, reused: reused === true };
        };
      });
    }
    return wholeRuns(work, this.id, `${treeKey(piece, individual)}.${species.sha256.slice(0, 12)}`, TREE_VARIANTS.length, async () => {
      const [script, lod, barks] = await Promise.all([readBlenderRecipeSource("greyhaven_trees.py"), readBlenderRecipeSource("nature_lod.py"), importTreeBarkSources(work)]);
      const [bark, barkNormal] = await Promise.all([resolveAssetObject(work, barks.bark), resolveAssetObject(work, barks.barkNormal)]);
      const files = { "greyhaven_trees.py": script.bytes, "nature_lod.py": lod.bytes, "bark.png": new Uint8Array(bark), "bark-normal.png": new Uint8Array(barkNormal), "species.json": species.bytes };
      const specs = TREE_VARIANTS.map((_variant, level) => createTreeSpec({
        piece, individual, level, scriptSha256: script.sha256, lodSha256: lod.sha256, barkSha256: sha256Bytes(bark), barkNormalSha256: sha256Bytes(barkNormal),
        speciesSha256: species.sha256, blenderVersion: script.blenderVersion,
      }));
      return { files, specs };
    });
  },
  accept: acceptPiece,
};

const GREYHAVEN_PINES: RecipeFamily = {
  id: "greyhaven-pines", label: "Greyhaven pines", manifest: PINES_MANIFEST, target: "piece", build: "bun scripts/build-greyhaven-pines.ts --out <dir>",
  builds: { lod0: "Full detail (a GLB). The pines build whole: no structure-only run until their components (#1045)." },
  validate: validatePinesManifest,
  parameters: recipeParameters,
  targets: (manifest: RecipeManifest) => Object.keys(manifest.pieces),
  async plan(work, manifest: RecipeManifest, request) {
    const piece = named(request, "piece", Object.keys(manifest.pieces))! as PinePiece;
    const individual = individualOf(request, pineIndividuals(piece).length);
    const species = editedSpecies(manifest, piece, request);
    return wholeRuns(work, this.id, `${piece}-${individual}.${species.sha256.slice(0, 12)}`, pineVariants(piece).length, async () => {
      const [script, trees, conifer, lod, mtree] = await Promise.all(["greyhaven_pines.py", "greyhaven_trees.py", "conifer_crown.py", "nature_lod.py", "mtree_tree.py"].map(readBlenderRecipeSource));
      // MTree (#1138): the pinned release archive, hash-checked, as the kit build reads it.
      const mtreeArchive = await readMtreeArchive();
      const load = await catalogImporter(work);
      const [bark, barkNormal, needles, needleAlpha] = await Promise.all([PINES_SOURCES.bark, PINES_SOURCES.barkNormal, PINES_SOURCES.needles, PINES_SOURCES.needleAlpha].map(load));
      const files = {
        "greyhaven_pines.py": script!.bytes, "greyhaven_trees.py": trees!.bytes, "conifer_crown.py": conifer!.bytes, "nature_lod.py": lod!.bytes,
        "mtree_tree.py": mtree!.bytes, "modular_tree.zip": mtreeArchive,
        "bark.png": bark!, "bark-normal.png": barkNormal!, "needles.jpg": needles!, "needle-alpha.jpg": needleAlpha!, "species.json": species.bytes,
      };
      const hashes = {
        script: script!.sha256, trees: trees!.sha256, conifer: conifer!.sha256, lod: lod!.sha256, mtree: mtree!.sha256, mtreeArchive: MTREE_SOURCE.sha256, bark: sha256Bytes(bark!), barkNormal: sha256Bytes(barkNormal!),
        needles: sha256Bytes(needles!), needleAlpha: sha256Bytes(needleAlpha!), species: species.sha256,
      };
      return { files, specs: pineVariants(piece).map((_variant, level) => createPineSpec({ piece, individual, level, hashes, blenderVersion: script!.blenderVersion })) };
    });
  },
  accept: acceptPiece,
};

const OUTPOST_HOUSE: RecipeFamily = {
  id: "outpost-house", label: "Greyhaven Outpost houses", manifest: OUTPOST_HOUSE_MANIFEST, target: "variant", build: "bun scripts/build-outpost-house.ts build --out <dir> --variants <variant>",
  builds: { structure: "The structural plan alone (plan.json: footprint, elevations, items).", lod0: "The plan, its modules, the materials and the LOD0 assembly (a GLB)." },
  components: [
    { id: "plan", stages: ["plan"], help: "Footprint, roofline, elevations and chimney (seed group layout)." },
    { id: "modules", stages: ["module.*", "lod1.*"], help: "Each kit module the plan uses and its lod1 collapse." },
    { id: "materials", stages: ["materials"], help: "Roofing, wear and palette." },
    { id: "far", stages: ["proxies", "far-geometry", "chain", "far-bake"], help: "Collision proxies, far cards and impostor, the LOD chain and the baked far pages." },
    { id: "assemblies", stages: ["assembly.*", "descriptor"], help: "Each level with its materials, and the house's descriptor." },
  ],
  validate: validateOutpostHouseManifest,
  parameters: outpostHouseParameters,
  targets: (manifest: OutpostHouseManifest) => Object.keys(manifest.variants),
  async plan(_work, manifest: OutpostHouseManifest, request) {
    if (request.individual !== undefined) throw new RequestError("$.request.individual", "a house has no individuals");
    const variant = named(request, "variant", Object.keys(manifest.variants), true);
    const stages = await outpostHouseStages({
      ...(variant ? { variant, key: `outpost.house.${variant}` } : {}), ...(request.set ? { set: request.set } : {}), ...(request.seeds ? { seeds: request.seeds } : {}),
    }, manifest);
    return { kind: "components", recipe: HOUSE_COMPONENT_RECIPE, stages, builds: { structure: ["plan"], lod0: ["assembly.lod0"] } };
  },
  accept: acceptVariant,
};

const FENCE_WALL: RecipeFamily = {
  id: "fence-wall", label: "Fences and walls that connect", manifest: FENCE_WALL_MANIFEST, target: "variant", build: "bun scripts/build-fence-wall.ts --out <dir>",
  builds: { structure: "The five pieces, untextured.", lod0: "The five pieces with their material (a GLB each)." },
  components: [
    { id: "pieces", stages: ["piece.*"], help: "Each piece at quarter turn 0, untextured." },
    { id: "materials", stages: ["materials"], help: "The style's textured material." },
    { id: "assemblies", stages: ["connection", "assembly.*", "preview.*", "descriptor"], help: "The connection check, each piece and preview dressed, and the descriptor." },
  ],
  validate: validateFenceWallManifest,
  parameters: fenceWallParameters,
  targets: (manifest: FenceWallManifest) => Object.keys(manifest.variants),
  async plan(_work, manifest: FenceWallManifest, request) {
    if (request.individual !== undefined) throw new RequestError("$.request.individual", "a fence has no individuals");
    const variant = named(request, "variant", Object.keys(manifest.variants))!;
    const stages = await fenceWallStages({ variant, ...(request.set ? { set: request.set } : {}), ...(request.seeds ? { seeds: request.seeds as never } : {}) }, manifest);
    const ids = (prefix: string) => stages.map((stage) => stage.id).filter((id) => id.startsWith(prefix));
    return { kind: "components", recipe: "fence-wall", stages, builds: { structure: ids("piece."), lod0: ids("assembly.") } };
  },
  accept: acceptVariant,
};

const FIELD_PATH: RecipeFamily = {
  id: "field-path", label: "Field paths that connect", manifest: FIELD_PATH_MANIFEST, target: "variant", build: "bun scripts/build-field-path-tiles.ts --out <dir>",
  builds: { lod0: "The sixteen tiles (RGBA8 images)." },
  components: [
    { id: "tiles", stages: ["tile.*"], help: "Each of the sixteen edge pieces." },
    { id: "atlas", stages: ["atlas", "preview.*"], help: "The atlas of the tiles and each preview layout." },
  ],
  validate: validateFieldPathManifest,
  parameters: fieldPathParameters,
  targets: (manifest: FieldPathManifest) => Object.keys(manifest.variants),
  async plan(_work, manifest: FieldPathManifest, request) {
    if (request.individual !== undefined) throw new RequestError("$.request.individual", "a tile family has no individuals");
    const variant = named(request, "variant", Object.keys(manifest.variants), true);
    const stages = await fieldPathStages(manifest, { ...(variant ? { variant } : {}), ...(request.set ? { set: request.set } : {}), ...(request.seeds ? { seeds: request.seeds as never } : {}) });
    return { kind: "components", recipe: "field-path", stages, builds: { lod0: stages.map((stage) => stage.id).filter((id) => id.startsWith("tile.")) } };
  },
  accept: acceptVariant,
};

/** The families the server runs, in listing order. */
export const RECIPE_FAMILIES: readonly RecipeFamily[] = [GREYHAVEN_TREES, GREYHAVEN_PINES, OUTPOST_HOUSE, FENCE_WALL, FIELD_PATH];

// ---------------------------------------------------------------------------------------------------- manifests

/**
 * A manifest as the repository writes them: two-space indents; on one line an array of plain values, a short array of
 * them (a range, a curve's points) and a short object of plain values (`{ "windows": 2, "door": true }`, a placement).
 * JSON keeps no difference between 1 and 1.0, so a value written `1.0` comes back `1`: the same manifest, canonically.
 */
export function formatManifest(value: unknown): string {
  const scalar = (item: unknown) => item === null || typeof item !== "object";
  const plain = (item: unknown): boolean => scalar(item) || (Array.isArray(item) && item.every(plain));
  const inline = (item: unknown): string => Array.isArray(item) ? `[${item.map(inline).join(", ")}]`
    : item !== null && typeof item === "object" ? `{ ${Object.entries(item).map(([key, child]) => `${JSON.stringify(key)}: ${inline(child)}`).join(", ")} }` : JSON.stringify(item);
  const write = (item: unknown, indent: string): string => {
    if (Array.isArray(item)) {
      if (item.every(scalar) || (item.every(plain) && inline(item).length <= 100)) return inline(item);
      return `[\n${item.map((child) => `${indent}  ${write(child, `${indent}  `)}`).join(",\n")}\n${indent}]`;
    }
    if (item !== null && typeof item === "object") {
      const entries = Object.entries(item);
      if (!entries.length) return "{}";
      if (entries.every(([, child]) => plain(child)) && inline(item).length <= 64) return inline(item);
      return `{\n${entries.map(([key, child]) => `${indent}  ${JSON.stringify(key)}: ${write(child, `${indent}  `)}`).join(",\n")}\n${indent}}`;
    }
    return JSON.stringify(item);
  };
  return `${write(value, "")}\n`;
}

async function readManifest(root: string, family: RecipeFamily) {
  return family.validate(JSON.parse(await readFile(path.join(root, family.manifest), "utf8")));
}

/**
 * Save `value` as the family's manifest once it validates. An unchanged manifest (the same canonical JSON) leaves the
 * file as it is; otherwise it is written whole through a temporary file.
 */
async function saveManifest(root: string, family: RecipeFamily, value: unknown) {
  const manifest = family.validate(value);
  const file = path.join(root, family.manifest);
  const canonical = canonicalJson(manifest as never);
  const current = await readFile(file, "utf8").then((text) => canonicalJson(JSON.parse(text)), () => null);
  if (current !== canonical) {
    await writeFile(`${file}.saving`, formatManifest(manifest));
    await rename(`${file}.saving`, file);
  }
  return { saved: current !== canonical, manifest: family.manifest, canonicalSha256: sha256Text(canonical), rebuild: family.build };
}

// ---------------------------------------------------------------------------------------------------- operations

const isDescriptor = (value: any) => value !== null && typeof value === "object" && value.schemaVersion === 1 && typeof value.id === "string"
  && typeof value.version === "string" && Array.isArray(value.inputs) && Array.isArray(value.outputs) && value.parameterSchema !== null && typeof value.parameterSchema === "object";

/**
 * Every registered operation: the descriptors the package's operation and recipe modules export (alone or in a table,
 * such as high-to-low's), and the Outpost house family's, by id and version. What workflow-editor's palette offers.
 */
export async function listOperations() {
  const root = ROOT;
  const exports: Record<string, string> = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")).exports;
  const found = new Map<string, Json>();
  const take = (value: any) => {
    for (const candidate of isDescriptor(value) ? [value] : value && typeof value === "object" && !Array.isArray(value) ? Object.values(value) : Array.isArray(value) ? value : []) {
      if (isDescriptor(candidate)) found.set(`${candidate.id}@${candidate.version}`, candidate);
    }
  };
  for (const [subpath, target] of Object.entries(exports)) {
    if (!subpath.startsWith("./operations") && !subpath.startsWith("./recipes")) continue;
    for (const value of Object.values(await import(path.join(root, target)))) take(value);
  }
  take(OUTPOST_HOUSE_OPERATIONS);
  return [...found.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((operation) => ({
    id: operation.id, version: operation.version, category: operation.category, label: operation.label, description: operation.description,
    inputs: operation.inputs, outputs: operation.outputs, parameterSchema: operation.parameterSchema,
  }));
}

// ---------------------------------------------------------------------------------------------------- runs

type RunStatus = "queued" | "running" | "done" | "failed" | "cancelled";
interface Run {
  id: string;
  request: RunRequest;
  family: RecipeFamily;
  plan: RecipePlan;
  wanted: string[];
  /** A component build's stages (the closure of `wanted`) and the components it keeps. */
  stages?: ComponentStage[];
  preserve?: Record<string, ComponentEvidence>;
  status: RunStatus;
  controller: AbortController;
  done: Promise<void>;
  queuedAt: number;
  startedAt?: number;
  seconds?: number;
  result?: Json;
  record?: ComponentBuild["record"];
  error?: Json;
  steps: BlenderStep[];
}

const REQUEST_FIELDS = new Set(["recipe", "piece", "variant", "individual", "set", "seeds", "build", "pin", "preserve", "channel"]);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** A posted run request's shape, before the family reads it. */
export function checkRunRequest(value: unknown): RunRequest {
  if (!isObject(value)) throw new RequestError("$.request", "must be an object");
  for (const key of Object.keys(value)) if (!REQUEST_FIELDS.has(key)) throw new RequestError(`$.request.${key}`, "is not a field of a run request");
  if (typeof value.recipe !== "string") throw new RequestError("$.request.recipe", "must name a recipe");
  for (const key of ["piece", "variant", "channel"] as const) if (value[key] !== undefined && typeof value[key] !== "string") throw new RequestError(`$.request.${key}`, "must be a string");
  for (const key of ["set", "seeds", "preserve"] as const) if (value[key] !== undefined && !isObject(value[key])) throw new RequestError(`$.request.${key}`, "must be an object");
  if (value.build !== undefined && typeof value.build !== "string" && !(Array.isArray(value.build) && value.build.length && value.build.every((id) => typeof id === "string"))) {
    throw new RequestError("$.request.build", "must name a build (structure, lod0, all) or list stage ids");
  }
  if (value.pin !== undefined) {
    const pin = value.pin;
    if (!isObject(pin) || typeof pin.run !== "string" || !Array.isArray(pin.components) || !pin.components.every((id) => typeof id === "string")) {
      throw new RequestError("$.request.pin", "must be { run: <run id>, components: [<component or stage id>, …] }");
    }
  }
  return value as unknown as RunRequest;
}

/** The stages `wanted` needs, in build order: those ids and every stage they read, directly or through others. */
export function stageClosure(stages: readonly ComponentStage[], wanted: readonly string[]): ComponentStage[] {
  const ids = stages.map((stage) => stage.id);
  for (const id of wanted) if (!ids.includes(id)) throw new RequestError("$.request.build", `'${id}' is not a stage of this build: ${ids.join(", ")}`);
  const needed = new Set(wanted);
  for (const stage of [...stages].reverse()) {
    if (!needed.has(stage.id)) continue;
    for (const input of Object.values(stage.inputs ?? {})) {
      if (typeof input === "string") needed.add(input);
      else if (Array.isArray(input)) for (const id of input) needed.add(id);
    }
  }
  return stages.filter((stage) => needed.has(stage.id));
}

/** The ids a request's `build` names in a plan. */
function wantedIds(plan: RecipePlan, build: RunRequest["build"], target: string): string[] {
  const all = plan.kind === "components" ? plan.stages.map((stage) => stage.id) : plan.runs.map((run) => run.id);
  if (build === undefined || build === "all") return all;
  if (typeof build === "string") {
    const ids = plan.builds[build];
    if (!ids?.length) throw new RequestError("$.request.build", `${target} has no '${build}' build; it has ${[...Object.keys(plan.builds), "all"].join(", ")}`);
    return ids;
  }
  for (const id of build) if (!all.includes(id)) throw new RequestError("$.request.build", `'${id}' is not a stage of ${target}: ${all.join(", ")}`);
  return build;
}

export interface RecipeServerOptions {
  /** The repository whose manifests are read and saved. */
  root?: string;
  /** The server's object store, caches and workspaces. */
  work: string;
  /** A page to serve at /, from the same origin (the workbench, #1014). */
  pageDir?: string;
  families?: readonly RecipeFamily[];
  /** The warm Blender's state, for /api/info. */
  warm?: { pool?: WarmBlender; verdicts?: WarmVerdicts; check?: string };
  /** Finished runs kept in memory (and their outputs served). Default 200. */
  keep?: number;
}

/** The recipe server's request handler. */
export function recipeServer(options: RecipeServerOptions) {
  const root = options.root ?? ROOT;
  const work = path.resolve(options.work);
  const families = options.families ?? RECIPE_FAMILIES;
  const keep = options.keep ?? 200;
  const runs = new Map<string, Run>();
  const objects = new Map<string, AssetRef>();
  let counter = 0;
  let queue: Promise<void> = Promise.resolve();
  let operations: Promise<Json[]> | undefined;

  const family = (id: string) => {
    const found = families.find((candidate) => candidate.id === id);
    if (!found) throw new RequestError("$.request.recipe", `'${id}' is not a recipe with a manifest: ${families.map((f) => f.id).join(", ")}`, 404);
    return found;
  };
  const ref = (asset: AssetRef) => {
    objects.set(asset.sha256, asset);
    return { sha256: asset.sha256, byteLength: asset.byteLength, mediaType: asset.mediaType, kind: asset.kind, url: `/api/objects/${asset.sha256}` };
  };
  const view = (run: Run) => ({
    id: run.id, status: run.status, url: `/api/runs/${run.id}`, request: run.request, build: run.wanted,
    ...(run.seconds !== undefined ? { seconds: run.seconds } : {}), ...(run.result ? run.result : {}), blender: run.steps, ...(run.error ? { error: run.error } : {}),
  });

  /** The evidence a pin keeps: an earlier run's record of each named component (a manifest component stands for its stages). */
  function pinned(request: RunRequest, manifest: any, stageIds: string[]): Record<string, ComponentEvidence> {
    const preserve: Record<string, ComponentEvidence> = { ...(request.preserve ?? {}) };
    if (!request.pin) return preserve;
    const earlier = runs.get(request.pin.run);
    if (!earlier?.record) throw new RequestError("$.request.pin.run", `run '${request.pin.run}' is not a finished component build this server kept`);
    if (earlier.request.recipe !== request.recipe) throw new RequestError("$.request.pin.run", `run '${request.pin.run}' built ${earlier.request.recipe}, not ${request.recipe}`);
    const groups = new Map<string, string[]>((manifest.components ?? []).map((component: { id: string; stages: string[] }) => [component.id, component.stages]));
    for (const id of request.pin.components) {
      for (const stage of groups.get(id) ?? [id]) {
        if (!stageIds.includes(stage)) continue;
        const evidence = earlier.record.components[stage];
        if (!evidence) throw new RequestError("$.request.pin.components", `run '${earlier.id}' did not build '${stage}'`);
        preserve[stage] = evidence;
      }
    }
    return preserve;
  }

  async function execute(run: Run) {
    const signal = run.controller.signal;
    if (signal.aborted) { run.status = "cancelled"; return; }
    run.status = "running";
    run.startedAt = performance.now();
    try {
      if (run.plan.kind === "components") {
        const stages = run.stages!, preserve = run.preserve ?? {};
        const recipe = run.plan.recipe;
        const build = await withBlenderSteps(run.steps, signal, () => buildComponents(work, recipe, stages, { preserve, signal }));
        run.record = build.record;
        run.result = {
          totals: build.totals,
          stages: build.stages.map((stage) => ({ id: stage.id, status: stage.status, output: ref(stage.output), elements: stage.elements, bytesWritten: stage.bytesWritten, observations: stage.observations })),
          outputs: Object.fromEntries(Object.entries(build.outputs).map(([id, asset]) => [id, ref(asset)])),
          record: build.record,
        };
      } else {
        const plan = run.plan;
        const wanted = plan.runs.filter((item) => run.wanted.includes(item.id));
        const stages = await withBlenderSteps(run.steps, signal, async () => {
          if (!wanted.length) return [];
          signal.throwIfAborted();
          const buildLevel = await plan.prepare(signal);
          const out: Json[] = [];
          for (const item of wanted) {
            signal.throwIfAborted();
            const { asset, observations, reused } = await buildLevel(item);
            out.push({ id: item.id, status: reused ? "reused" : "executed", output: ref(asset), observations });
          }
          return out;
        });
        run.result = {
          totals: { executed: stages.filter((s) => s.status === "executed").length, reused: stages.filter((s) => s.status === "reused").length, preserved: 0 },
          stages, outputs: Object.fromEntries(stages.map((stage) => [stage.id, stage.output])),
        };
      }
      run.status = signal.aborted ? "cancelled" : "done";
    } catch (error) {
      run.status = signal.aborted || (error instanceof Error && error.name === "AbortError") ? "cancelled" : "failed";
      run.error = errorBody(error);
    } finally {
      run.seconds = Math.round((performance.now() - (run.startedAt ?? performance.now())) / 10) / 100;
      // The stages' workspaces (inputs written for Blender, receipts) are spent: the outputs are in the object store and
      // the caches. Runs execute one at a time, so no other run is using them.
      await rm(path.join(work, "work"), { recursive: true, force: true });
    }
  }

  async function startRun(value: unknown) {
    const request = checkRunRequest(value);
    const recipe = family(request.recipe);
    const manifest = await readManifest(root, recipe);
    let plan: RecipePlan;
    try {
      plan = await recipe.plan(work, manifest, request);
    } catch (error) {
      // The family could not plan this request: a value out of range (its validator names the JSON path) or values that
      // do not fit together (a house's walls and their length), so the request is what has to change.
      if (error instanceof RequestError) throw error;
      const body = errorBody(error);
      throw new RequestError(body.path ?? "$.request", body.reason ?? body.error);
    }
    const target = `${recipe.id} ${request.piece ?? request.variant ?? "(defaults)"}`;
    const wanted = wantedIds(plan, request.build, target);
    if ((request.pin || request.preserve) && plan.kind !== "components") throw new RequestError(request.pin ? "$.request.pin" : "$.request.preserve", `${target} builds whole; there are no components to keep`);
    const stages = plan.kind === "components" ? stageClosure(plan.stages, wanted) : undefined;
    const preserve = stages ? pinned(request, manifest, stages.map((stage) => stage.id)) : undefined;
    if (request.channel !== undefined) {
      for (const other of runs.values()) if (other.request.channel === request.channel && (other.status === "queued" || other.status === "running")) other.controller.abort();
    }
    const run: Run = {
      id: `r${++counter}`, request, family: recipe, plan, wanted, ...(stages ? { stages } : {}), ...(preserve ? { preserve } : {}),
      status: "queued", controller: new AbortController(), done: Promise.resolve(), queuedAt: performance.now(), steps: [],
    };
    run.done = queue = queue.then(() => execute(run));
    runs.set(run.id, run);
    for (const [id, old] of runs) {
      if (runs.size <= keep) break;
      if (old.status !== "queued" && old.status !== "running") runs.delete(id);
    }
    return run;
  }

  async function respond(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const refused = crossOriginRefusal(request, url);
    if (refused) return refused;
    const parts = url.pathname.replace(/^\/+|\/+$/g, "").split("/");
    const method = request.method;
    const body = async () => {
      try { return await request.json(); } catch { throw new RequestError("$", "the body must be JSON"); }
    };
    if (parts[0] !== "api") {
      if (!options.pageDir || method !== "GET") return new Response("not found", { status: 404 });
      const file = servable(within(options.pageDir, url.pathname.replace(/^\/+/, "")));
      if (!file) return new Response("not found", { status: 404 });
      return new Response(Bun.file(file), { headers: { "content-type": LOCAL_MEDIA.get(path.extname(file)) ?? "application/octet-stream", "cache-control": "no-store" } });
    }
    const [, resource, id, action] = parts;
    if (resource === "info" && method === "GET") {
      const warm = options.warm;
      return Response.json({
        protocol: RECIPE_SERVER_PROTOCOL, work,
        blender: warm?.pool ? { warm: true, check: warm.check, executable: warm.pool.executable, ...warm.pool.status(), recipes: [...(warm.verdicts?.values() ?? [])] } : { warm: false },
        runs: [...runs.values()].map((run) => ({ id: run.id, status: run.status, recipe: run.request.recipe })),
      });
    }
    if (resource === "recipes" && !id && method === "GET") {
      return Response.json({
        recipes: await Promise.all(families.map(async (f) => {
          const manifest = await readManifest(root, f).catch((error) => ({ invalid: errorBody(error) }));
          return {
            recipe: f.id, label: f.label, manifest: f.manifest, target: f.target, build: f.build, builds: { ...f.builds, all: "Every stage of the piece or variant." },
            ...("invalid" in manifest ? { invalid: manifest.invalid } : { [f.target === "piece" ? "pieces" : "variants"]: f.targets(manifest) }),
          };
        })),
      });
    }
    if (resource === "recipes" && id && !action && method === "GET") {
      const f = family(decodeURIComponent(id));
      const manifest = await readManifest(root, f);
      return Response.json({ ...f.parameters(manifest), server: { target: f.target, build: f.build, builds: { ...f.builds, all: "Every stage." }, ...(f.components ? { components: f.components } : {}) } });
    }
    if (resource === "recipes" && id && action === "manifest" && method === "PUT") {
      return Response.json(await saveManifest(root, family(decodeURIComponent(id)), await body()));
    }
    if (resource === "recipes" && id && action === "accept" && method === "POST") {
      const f = family(decodeURIComponent(id));
      const request = checkRunRequest({ ...(await body()), recipe: f.id });
      return Response.json(await saveManifest(root, f, f.accept(await readManifest(root, f), request)));
    }
    if (resource === "operations" && method === "GET") {
      operations ??= listOperations();
      return Response.json({ operations: await operations });
    }
    if (resource === "runs" && !id && method === "POST") {
      const run = await startRun(await body());
      if (url.searchParams.has("wait")) await run.done;
      return Response.json(view(run), { status: run.status === "queued" || run.status === "running" ? 202 : 200 });
    }
    if (resource === "runs" && id) {
      const run = runs.get(id);
      if (!run) return Response.json({ error: `no run '${id}'` }, { status: 404 });
      if (action === "cancel" && method === "POST") {
        run.controller.abort();
        // A queued run never starts; a running one stops at its next stage (a warm Blender run in flight is killed).
        if (run.status === "queued") run.status = "cancelled";
        else await run.done;
        return Response.json(view(run));
      }
      if (!action && method === "GET") {
        const wait = Number(url.searchParams.get("wait") ?? 0);
        if (wait > 0) await Promise.race([run.done, new Promise((resolve) => setTimeout(resolve, Math.min(wait, 600) * 1000))]);
        return Response.json(view(run));
      }
    }
    if (resource === "objects" && id && method === "GET") {
      const asset = objects.get(id);
      if (!asset) return new Response("not found", { status: 404 });
      return new Response(await resolveAssetObject(work, asset), { headers: { "content-type": asset.mediaType, "cache-control": "no-store" } });
    }
    return Response.json({ error: `no ${method} ${url.pathname}` }, { status: 404 });
  }

  return {
    async fetch(request: Request): Promise<Response> {
      try {
        return await respond(request);
      } catch (error) {
        // A request error, or a validator's (it names a JSON path), is the caller's; anything else is the server's.
        const body = errorBody(error);
        const status = error instanceof RequestError ? error.status : (error as { status?: number })?.status ?? (body.path ? 400 : 500);
        return Response.json(body, { status });
      }
    },
    runs,
    /** Wait for every queued and running run. */
    idle: () => queue,
  };
}

// ---------------------------------------------------------------------------------------------------- CLI

if (import.meta.main) {
  const args = process.argv.slice(2);
  const usage = (message: string): never => { console.error(`${message}\n${USAGE}`); process.exit(2); };
  const option = (name: string) => {
    const i = args.indexOf(name);
    if (i < 0) return undefined;
    const value = args[i + 1];
    return value === undefined || value.startsWith("--") ? usage(`${name} needs a value`) : value;
  };
  const known = new Set(["--port", "--work", "--workers", "--check", "--page", "--cold"]);
  for (const arg of args) if (arg.startsWith("--") && !known.has(arg)) usage(`unknown option ${arg}`);
  const port = Number(option("--port") ?? process.env.PORT ?? "4175");
  if (!Number.isInteger(port) || port < 0 || port > 65535) usage("--port must be a port number");
  const workers = Number(option("--workers") ?? "2");
  if (!Number.isInteger(workers) || workers < 1) usage("--workers must be a positive integer");
  const check = option("--check") ?? "first";
  if (!["first", "always", "off"].includes(check)) usage("--check must be first, always or off");
  const work = path.resolve(option("--work") ?? path.join(ROOT, ".artifacts", "recipe-server"));
  const page = option("--page");
  await mkdir(work, { recursive: true });
  // Every Blender step of the server shares one generation cache under --work, never a kit build's.
  process.env[GENERATION_CACHE_DIRECTORY_ENV] = path.join(work, ".asset-tooling", "cache");
  let warm: RecipeServerOptions["warm"];
  if (!args.includes("--cold")) {
    const pool = await new WarmBlender({ workers }).start();
    const installed = installWarmBlender(pool, { check: check as "first" | "always" | "off" });
    warm = { pool, verdicts: installed.verdicts, check };
    const stop = async () => { installed.restore(); await pool.close(); process.exit(0); };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  }
  const handler = recipeServer({ work, ...(page ? { pageDir: path.resolve(page) } : {}), ...(warm ? { warm } : {}) });
  const server = Bun.serve({ hostname: "127.0.0.1", port, idleTimeout: 0, fetch: handler.fetch });
  console.log(`Recipe server: http://${server.hostname}:${server.port}/api/recipes (work ${work}; Blender ${warm ? `warm, ${workers} process(es), check ${check}` : "cold"})`);
  if (!existsSync(path.join(ROOT, "node_modules"))) console.log("(run bun install first)");
}
