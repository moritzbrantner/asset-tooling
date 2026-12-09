// Partial regeneration of a Greyhaven tree (#139, docs/greyhaven-trees.md#partial-regeneration): one crowned tree of
// adapters/blender/greyhaven_trees.py as eight components, each one external.blender.script@1 run of the recipe's schema
// 2 built through runAssetOperation (src/component-builds.ts):
//
//   structure                 the grown skeleton and its fit to the species' height   (seed group structure)
//   bark.lod0 .. bark.lod2    each level's bark tubes, from the structure                (structure)
//   foliage                   the cards, their light and the crown's light on each bark  (foliage; foliage edits)
//   assembly.lod0 .. lod2     each level's GLB from them, coloured with the palette      (palette; palette edits)
//
// A palette edit runs the three assemblies; a foliage edit or reseed the foliage and the assemblies; the structure and
// the bark are reused, never regrown. With no edits and every seed group at the individual's seed the assemblies are
// schema 1's GLBs, byte for byte. The kit build (scripts/build-greyhaven-trees.ts) still uses schema 1.
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { resolveAssetObject, storeAssetObject, type AssetOperationRunContext } from "../src/asset-store.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { buildComponents, type ComponentBuildOptions, type ComponentStage } from "../src/component-builds.js";
import { generateAsset } from "../src/core.js";
import { createAssetOperationDescriptor, createAssetRef, type AssetOperationResult, type AssetRef, type CanonicalJsonObject } from "../src/operations.js";
import { TREE_INDIVIDUALS, TREE_VARIANTS, importTreeBarkSources, type TreePiece } from "./build-greyhaven-trees.ts";

export const TREE_COMPONENT_RECIPE = "greyhaven-trees";
/** Bump when the stage wrapper's semantics change; the recipe's own code identity is its script SHA-256. */
export const TREE_COMPONENTS_VERSION = 1;
export const TREE_SEED_GROUPS = ["structure", "foliage", "palette"] as const;
/** What a foliage edit may change over the piece's crown growth (the recipe's FOLIAGE_CONTROLS) and a palette edit. */
export const TREE_FOLIAGE_CONTROLS = ["cards", "card", "inner", "cull", "outward", "lift", "roll", "clumping", "clumpSize", "foliage", "leaf"] as const;
export const TREE_PALETTE_CONTROLS = ["shade", "sun"] as const;
export const TREE_LEVELS = [0, 1, 2] as const;

export type TreeSeedGroup = (typeof TREE_SEED_GROUPS)[number];
export type TreeComponentRequest = {
  piece: Exclude<TreePiece, "dead-oak">;
  individual?: number;
  /** Seed per group; a group left out keeps the individual's own seed. */
  seeds?: Partial<Record<TreeSeedGroup, number>>;
  foliage?: Partial<Record<(typeof TREE_FOLIAGE_CONTROLS)[number], number | string | [number, number]>>;
  palette?: Partial<Record<(typeof TREE_PALETTE_CONTROLS)[number], string>>;
};

const JSON_PORT = (id: string) => ({ id, assetKinds: ["component"], mediaTypes: ["application/json"] });
const PNG_PORT = (id: string) => ({ id, assetKinds: ["texture"], mediaTypes: ["image/png"] });
const GLB_PORT = (id: string) => ({ id, assetKinds: ["mesh"], mediaTypes: ["model/gltf-binary"] });
const descriptor = (component: string, inputs: object[], output: object) => createAssetOperationDescriptor({
  schemaVersion: 1, id: `recipe.greyhaven-trees.${component}`, version: "1", category: "recipe.component", inputs, outputs: [output],
  parameterSchema: { type: "object" },
});
const DESCRIPTORS = {
  structure: descriptor("structure", [], JSON_PORT("output")),
  bark: descriptor("bark", [JSON_PORT("structure")], JSON_PORT("output")),
  foliage: descriptor("foliage", [JSON_PORT("structure"), JSON_PORT("bark0"), JSON_PORT("bark1"), JSON_PORT("bark2")], JSON_PORT("output")),
  assembly: descriptor("assembly", [JSON_PORT("structure"), JSON_PORT("bark-level"), JSON_PORT("foliage"), PNG_PORT("bark"), PNG_PORT("bark-normal")], GLB_PORT("output")),
};
const OUTPUTS = { structure: "structure.json", bark: "bark.json", foliage: "foliage.json", assembly: "tree.glb" } as const;
/** Operation port ids are lowercase tokens; these two are the recipe's camelCase inputs. */
const RECIPE_INPUTS: Record<string, string> = { "bark-level": "barkLevel", "bark-normal": "barkNormal" };

function only(value: object | undefined, allowed: readonly string[], label: string) {
  for (const key of Object.keys(value ?? {})) if (!allowed.includes(key)) throw new Error(`${label} may change only ${allowed.join(", ")}, not ${key}`);
  return { ...value };
}

/** Validates a request's shape; the recipe validates every value again before it grows anything. */
export function normalizeTreeComponentRequest(request: TreeComponentRequest) {
  if (request.piece === ("dead-oak" as string)) throw new Error("the dead oak has no crown to build as components");
  const individual = request.individual ?? 1;
  if (!Number.isInteger(individual) || individual < 1 || individual > TREE_INDIVIDUALS) throw new Error(`individual is 1..${TREE_INDIVIDUALS}`);
  const seeds = only(request.seeds, TREE_SEED_GROUPS, "seeds") as Partial<Record<TreeSeedGroup, number>>;
  for (const [group, seed] of Object.entries(seeds)) if (!Number.isInteger(seed) || seed! < 0 || seed! >= 2 ** 31 - 16) throw new Error(`seed group ${group} is an integer 0..${2 ** 31 - 17}`);
  return {
    piece: request.piece, individual, seeds: Object.fromEntries(TREE_SEED_GROUPS.map((group) => [group, seeds[group] ?? null])) as Record<TreeSeedGroup, number | null>,
    foliage: only(request.foliage, TREE_FOLIAGE_CONTROLS, "foliage") as CanonicalJsonObject, palette: only(request.palette, TREE_PALETTE_CONTROLS, "palette") as CanonicalJsonObject,
  };
}

/** One component: write its inputs and spec into a workspace named by its operation cache key, run Blender, store the output. */
async function runComponent(root: string, component: keyof typeof DESCRIPTORS, files: Record<string, { bytes: Uint8Array; sha256: string }>,
  blenderVersion: string, invocation: { parameters: CanonicalJsonObject; inputs: Record<string, unknown> }, run?: AssetOperationRunContext): Promise<AssetOperationResult> {
  const args = invocation.parameters as Record<string, any>;
  const workspace = path.join(root, "work", "greyhaven-tree-components", run?.cacheKey ?? `${args.piece}-${component}`);
  await mkdir(workspace, { recursive: true });
  const inputs: Record<string, { path: string; sha256: string }> = {};
  for (const [name, file] of Object.entries(files)) {
    await writeFile(path.join(workspace, name), file.bytes);
    inputs[name === "greyhaven_trees.py" ? "script" : "lod"] = { path: name, sha256: file.sha256 };
  }
  for (const [port, value] of Object.entries(invocation.inputs)) {
    const ref = createAssetRef(value), name = `${port}${ref.mediaType === "image/png" ? ".png" : ".json"}`;
    await writeFile(path.join(workspace, name), await resolveAssetObject(root, ref));
    inputs[RECIPE_INPUTS[port] ?? port] = { path: name, sha256: ref.sha256 };
  }
  const spec = blenderScriptSpec({ assetId: `greyhaven-trees.components.${args.piece}`, inputs: inputs as never, blenderVersion, arguments: args, output: OUTPUTS[component] });
  const specPath = path.join(workspace, "asset.json");
  await writeFile(specPath, `${canonicalJson(spec)}\n`);
  const generated = await generateAsset(specPath);
  const bytes = await readFile(path.join(workspace, spec.output.path));
  const observations = (generated.receipt.observations as Record<string, any>).script as CanonicalJsonObject;
  const glb = component === "assembly";
  const output = (await storeAssetObject(root, {
    bytes, kind: glb ? "mesh" : "component", mediaType: glb ? "model/gltf-binary" : "application/json",
    metadata: { recipe: TREE_COMPONENT_RECIPE, component, piece: args.piece, individual: args.individual, ...(args.level === undefined ? {} : { level: args.level }) },
  })).asset;
  return { outputs: { output }, observations: { ...observations, blender: generated.cache.status === "miss" ? "ran" : "generation-cache" } };
}

/** The eight component stages of one tree, in dependency order. */
export async function greyhavenTreeComponentStages(root: string, request: TreeComponentRequest): Promise<ComponentStage[]> {
  const r = normalizeTreeComponentRequest(request);
  const script = await readBlenderRecipeSource("greyhaven_trees.py"), lod = await readBlenderRecipeSource("nature_lod.py");
  const barks = await importTreeBarkSources(root);
  const base = { schemaVersion: 2, piece: r.piece, individual: r.individual };
  const stage = (id: string, component: keyof typeof DESCRIPTORS, parameters: CanonicalJsonObject, inputs: Record<string, string | AssetRef>,
    elements: (observations: Record<string, any>) => number): ComponentStage => {
    const files = { "greyhaven_trees.py": script, ...(component === "assembly" ? { "nature_lod.py": lod } : {}) };
    return {
      id, parameters: { ...base, component, ...parameters }, inputs, elements: (result) => elements(result.observations),
      registration: {
        descriptor: DESCRIPTORS[component],
        implementation: {
          id: "asset-tooling.greyhaven-tree-components", version: String(TREE_COMPONENTS_VERSION), backend: "external.blender.script@1",
          blenderVersion: script.blenderVersion, script: script.sha256, ...(component === "assembly" ? { lod: lod.sha256 } : {}),
        },
        execute: (assetRoot, invocation, _context, run) => runComponent(assetRoot, component, files, script.blenderVersion, invocation as never, run),
      },
    };
  };
  return [
    stage("structure", "structure", { seeds: { structure: r.seeds.structure } }, {}, (o) => o.nodes),
    ...TREE_LEVELS.map((level) => stage(`bark.lod${level}`, "bark", { level }, { structure: "structure" }, (o) => o.vertices)),
    stage("foliage", "foliage", { seeds: { foliage: r.seeds.foliage }, foliage: r.foliage }, { structure: "structure", bark0: "bark.lod0", bark1: "bark.lod1", bark2: "bark.lod2" }, (o) => o.cards),
    ...TREE_LEVELS.map((level) => stage(`assembly.lod${level}`, "assembly", { level, seeds: { foliage: r.seeds.foliage, palette: r.seeds.palette }, foliage: r.foliage, palette: r.palette },
      { structure: "structure", "bark-level": `bark.lod${level}`, foliage: "foliage", bark: barks.bark, "bark-normal": barks.barkNormal }, (o) => o.hullTriangles ?? 0)),
  ];
}

/** Build one tree's components under `root`, reusing unchanged ones (and keeping `preserve`d ones). */
export async function buildGreyhavenTreeComponents(root: string, request: TreeComponentRequest, options?: ComponentBuildOptions) {
  return buildComponents(root, TREE_COMPONENT_RECIPE, await greyhavenTreeComponentStages(root, request), options);
}

/** The variant name of each assembled level, as the kit names them. */
export const treeComponentVariant = (level: (typeof TREE_LEVELS)[number]) => TREE_VARIANTS[level];

export const TREE_MATERIALS = { bark: "Greyhaven_Trees_Bark", leaves: "Greyhaven_Trees_Leaves" } as const;

/**
 * The indices and every attribute of each material's primitive in an assembled tree GLB, as plain arrays. `lod2` has
 * no leaves primitive: its hull is drawn with the bark material, in the bark's primitive.
 */
export async function treePrimitives(bytes: Uint8Array): Promise<Partial<Record<keyof typeof TREE_MATERIALS, Record<string, number[]>>>> {
  const document = await new NodeIO().readBinary(bytes);
  const primitives = document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives());
  const out: Partial<Record<keyof typeof TREE_MATERIALS, Record<string, number[]>>> = {};
  for (const [key, material] of Object.entries(TREE_MATERIALS) as [keyof typeof TREE_MATERIALS, string][]) {
    const found = primitives.find((p) => p.getMaterial()?.getName() === material);
    if (!found) continue;
    const arrays: Record<string, number[]> = { indices: Array.from(found.getIndices()!.getArray()!) };
    for (const semantic of found.listSemantics()) arrays[semantic] = Array.from(found.getAttribute(semantic)!.getArray()!);
    out[key] = arrays;
  }
  if (!out.bark) throw new Error(`the tree has no ${TREE_MATERIALS.bark} primitive`);
  return out;
}

/** Per material and attribute of two assembled trees: whether it is identical (a material neither has is left out). */
export async function compareTreePrimitives(before: Uint8Array, after: Uint8Array) {
  const [a, b] = [await treePrimitives(before), await treePrimitives(after)];
  const same = (x?: number[], y?: number[]) => x !== undefined && y !== undefined && x.length === y.length && x.every((v, i) => v === y[i]);
  const materials = (Object.keys(TREE_MATERIALS) as (keyof typeof TREE_MATERIALS)[]).filter((m) => a[m] || b[m]);
  return Object.fromEntries(materials.map((material) => [material, Object.fromEntries([...new Set([...Object.keys(a[material] ?? {}), ...Object.keys(b[material] ?? {})])]
    .sort().map((key) => [key, same(a[material]?.[key], b[material]?.[key])]))])) as Partial<Record<keyof typeof TREE_MATERIALS, Record<string, boolean>>>;
}
