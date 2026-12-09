// High to low (#1038, docs/high-to-low.md#the-module): the module every static kit piece is built through (the kit
// standard's "High to low"). Its three steps are registered asset operations, each one run of
// adapters/blender/high_to_low.py on GLBs, so a kit build chains them through runAssetOperation (cached by their
// build identity) and workflow-editor offers them in its palette (highToLowWorkflowEntries):
//
//   mesh.high-to-low.source@1    a mesh -> its detailed source: edges split to `edge` metres, displaced by a material
//                                class's procedural relief (stone, timber, bark, plaster, metal), seeded;
//   mesh.high-to-low.simplify@1  a mesh -> the game mesh at `triangles`, by quadric collapse (UV seams, colours and
//                                materials kept);
//   mesh.high-to-low.bake@1      source + game mesh -> the game mesh with an object-space normal map (render-engine
//                                NormalMapSpace::Object) and occlusion baked from the source on TEXCOORD_1 beside its
//                                tiling colour (`channel: "uv1"`; `keep-uv1` keeps unique UVs the mesh already has
//                                there, a grown tree's charts, #1039), on its own UVs (`keep`) or a fresh unwrap (`unique`).
//
// A recipe whose source lives only in its Blender session (a sculpt and its procedural material) calls high_to_low.py
// and lod_bake.py's functions in that session instead (crag.py's outcrops). The module also sizes maps by the kit
// standard's texel density (highToLowMapEdge), marks a baked material (markHighToLow) and renders the triptych review
// (highToLowTriptych).
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Document, Material } from "@gltf-transform/core";
import { runAssetOperation, type AssetOperationRunRegistration, type RunAssetOperationOptions } from "./asset-store.js";
import { resolveAssetObject } from "./asset-store.js";
import { blenderScriptSpec, runBlenderRecipe, type BlenderSpecInput } from "./blender-recipe-run.js";
import { readBlenderRecipeSource } from "./blender-recipe-source.js";
import { sha256Bytes } from "./hash.js";
import { createAssetOperationRegistry, type AssetOperationResult, type AssetRef, type CanonicalJsonObject } from "./operations.js";
import { createAssetOperationWorkflowNodeTemplates } from "./workflow-operations.js";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
export const HIGH_TO_LOW_RECIPE = "high-to-low-v1";
export const HIGH_TO_LOW_STAGES = ["source", "simplify", "bake"] as const;
export type HighToLowStage = (typeof HIGH_TO_LOW_STAGES)[number];
/** The material classes a detailed source's relief comes in (high_to_low.py's `relief`). */
export const HIGH_TO_LOW_MATERIALS = ["stone", "timber", "bark", "plaster", "metal"] as const;
export type HighToLowMaterial = (typeof HIGH_TO_LOW_MATERIALS)[number];
/** Where a bake's maps go: TEXCOORD_1 beside tiling colour, the level's own unique UVs, or a fresh unique unwrap. */
export const HIGH_TO_LOW_CHANNELS = ["uv1", "keep", "unique", "keep-uv1"] as const;
export type HighToLowChannel = (typeof HIGH_TO_LOW_CHANNELS)[number];
export const HIGH_TO_LOW_MAPS = ["normal", "colour", "orm", "occlusion"] as const;
export type HighToLowMap = (typeof HIGH_TO_LOW_MAPS)[number];
/** A unique unwrap's maps (lod_bake.py's own route), exactly. */
const UNIQUE_MAPS = ["normal", "colour", "orm"] as const;

/**
 * One pixel of the Greyhaven game camera on a piece 12 m away (50 degree vertical field of view, 1080 px):
 * 2 x 12 x tan 25 degrees / 1080 = 1.04 cm, the kit standard's texel.
 */
export const HIGH_TO_LOW_TEXEL = (2 * 12 * Math.tan((25 * Math.PI) / 180)) / 1080;
/** The share of its page a unique unwrap's islands cover (smart project packed with margins), measured on the proofs. */
export const HIGH_TO_LOW_COVERAGE = 0.75;
/** The KTX2 pass's cap for UASTC normal maps (KTX2_MAX_EDGE): a larger bake would be halved anyway. */
export const HIGH_TO_LOW_MAX_EDGE = 1024;

/**
 * The bake's edge for a surface of `area` square metres at `texel` metres per texel: the smallest power of two
 * (from `min` to `max`) whose texel is within a quarter of the target once the islands cover `coverage` of the page.
 */
export function highToLowMapEdge(area: number, { texel = HIGH_TO_LOW_TEXEL, coverage = HIGH_TO_LOW_COVERAGE, min = 64, max = HIGH_TO_LOW_MAX_EDGE } = {}) {
  if (!(area > 0) || !(texel > 0) || !(coverage > 0 && coverage <= 1)) throw new Error("highToLowMapEdge needs a positive area and texel and a coverage in (0, 1]");
  const ideal = Math.sqrt(area / coverage) / texel;
  let edge = min;
  while (edge < max && edge * 1.25 < ideal) edge *= 2;
  return edge;
}

/** The summed triangle area of every primitive of `document`, in its meshes' own units (node transforms ignored). */
export function surfaceArea(document: Document) {
  let area = 0;
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const position = primitive.getAttribute("POSITION");
    if (!position) continue;
    const indices = primitive.getIndices();
    const count = indices ? indices.getCount() : position.getCount();
    const corner = (i: number) => position.getElement(indices ? indices.getScalar(i) : i, [0, 0, 0]);
    for (let i = 0; i + 2 < count; i += 3) {
      const [a, b, c] = [corner(i), corner(i + 1), corner(i + 2)];
      const e = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], f = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
      area += Math.hypot(e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!) / 2;
    }
  }
  return area;
}

/** The glTF material extra of a map baked in object space (render-engine NormalMapSpace::Object). */
export const HIGH_TO_LOW_EXTRAS = { normalMapSpace: "object" } as const;
/** Mark `material`'s normal map as object space; glTF has no field for it. */
export function markHighToLow(material: Material) {
  return material.setExtras({ ...material.getExtras(), ...HIGH_TO_LOW_EXTRAS });
}

const GLB_PORT = { assetKinds: ["mesh", "scene"], mediaTypes: ["model/gltf-binary"], cardinality: "single", required: true } as const;
const REGISTRY = createAssetOperationRegistry([
  {
    schemaVersion: 1, id: "mesh.high-to-low.source", version: "1", category: "mesh.high-to-low",
    label: "High to low: detailed source",
    description: "Split a mesh's edges down to `edge` metres and displace it by a material class's procedural relief (stone chips, fractures, tool marks and worn arrises; timber grain and splits; bark furrows; plaster cracks; metal dents), seeded and deterministic; UVs, colours and materials are kept.",
    inputs: [{ id: "mesh", label: "Mesh (GLB)", ...GLB_PORT }],
    outputs: [{ id: "source", label: "Detailed source (GLB)", ...GLB_PORT }],
    parameterSchema: {
      type: "object", additionalProperties: false, required: ["material"],
      properties: {
        material: { type: "string", enum: [...HIGH_TO_LOW_MATERIALS], description: "The relief's material class." },
        seed: { type: "integer", minimum: 0, maximum: 2147483647, default: 0 },
        amplitude: { type: "number", minimum: 0.001, maximum: 0.1, default: 0.008, description: "Relief scale, metres." },
        edge: { type: "number", minimum: 0.004, maximum: 0.1, default: 0.012, description: "Longest edge after splitting, metres." },
      },
    },
  },
  {
    schemaVersion: 1, id: "mesh.high-to-low.simplify", version: "1", category: "mesh.high-to-low",
    label: "High to low: game mesh at a budget",
    description: "Collapse a mesh to a declared triangle budget (quadric edge collapse, which keeps the outline, UV seams and colours), its UVs, colours and materials kept.",
    inputs: [{ id: "mesh", label: "Mesh (GLB)", ...GLB_PORT }],
    outputs: [{ id: "mesh", label: "Game mesh (GLB)", ...GLB_PORT }],
    parameterSchema: {
      type: "object", additionalProperties: false, required: ["triangles"],
      properties: { triangles: { type: "integer", minimum: 16, maximum: 200000, description: "The triangle budget." } },
    },
  },
  {
    schemaVersion: 1, id: "mesh.high-to-low.bake", version: "1", category: "mesh.high-to-low",
    label: "High to low: object-space bake",
    description: "Bake the source onto the game mesh: an object-space normal map (render-engine NormalMapSpace::Object, glTF's +Y-up frame) and, by `maps`, occlusion, ORM or colour, on TEXCOORD_1 beside the tiling colour (`uv1`, unwrapped; `keep-uv1` on the unique UVs the mesh already has there), on the mesh's own unique UVs (`keep`) or on a fresh unique unwrap (`unique`).",
    inputs: [{ id: "source", label: "Detailed source (GLB)", ...GLB_PORT }, { id: "mesh", label: "Game mesh (GLB)", ...GLB_PORT }],
    outputs: [{ id: "baked", label: "Baked game mesh (GLB)", ...GLB_PORT }],
    parameterSchema: {
      type: "object", additionalProperties: false, required: ["size"],
      properties: {
        size: { type: "integer", enum: [16, 32, 64, 128, 256, 512, 1024, 2048], description: "Map edge, texels (highToLowMapEdge)." },
        samples: { type: "integer", minimum: 1, maximum: 64, default: 4 },
        margin: { type: "integer", minimum: 1, maximum: 16, default: 2, description: "Texels between islands." },
        occlusion: { type: "boolean", default: true, description: "Occlusion takes the source's ambient occlusion." },
        channel: { type: "string", enum: [...HIGH_TO_LOW_CHANNELS], default: "uv1" },
        maps: { type: "array", items: { type: "string", enum: [...HIGH_TO_LOW_MAPS] }, uniqueItems: true, default: ["normal", "occlusion"] },
      },
    },
  },
]);

export const HIGH_TO_LOW_SOURCE_OPERATION = REGISTRY.get("mesh.high-to-low.source", "1")!;
export const HIGH_TO_LOW_SIMPLIFY_OPERATION = REGISTRY.get("mesh.high-to-low.simplify", "1")!;
export const HIGH_TO_LOW_BAKE_OPERATION = REGISTRY.get("mesh.high-to-low.bake", "1")!;
export const HIGH_TO_LOW_OPERATIONS = REGISTRY.list();
const DESCRIPTORS = { source: HIGH_TO_LOW_SOURCE_OPERATION, simplify: HIGH_TO_LOW_SIMPLIFY_OPERATION, bake: HIGH_TO_LOW_BAKE_OPERATION } as const;
const OUTPUT_PORT = { source: "source", simplify: "mesh", bake: "baked" } as const;

export type HighToLowSourceParameters = { material: HighToLowMaterial; seed: number; amplitude: number; edge: number };
export type HighToLowSimplifyParameters = { triangles: number };
export type HighToLowBakeParameters = { size: number; samples: number; margin: number; occlusion: boolean; channel: HighToLowChannel; maps: HighToLowMap[] };
export type HighToLowParameters = { source: HighToLowSourceParameters; simplify: HighToLowSimplifyParameters; bake: HighToLowBakeParameters };

function record(value: unknown, location: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${location} must be an object`);
  return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, allowed: readonly string[], location: string) {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(`${location} has no parameter '${key}'`);
}

function integer(value: unknown, min: number, max: number, location: string) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new Error(`${location} must be an integer in ${min}..${max}`);
  return value;
}

function number(value: unknown, min: number, max: number, location: string) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw new Error(`${location} must be a number in ${min}..${max}`);
  return value;
}

/** A stage's parameters checked against its schema with every default filled: what the build identity hashes. */
export function normalizeHighToLowParameters<S extends HighToLowStage>(stage: S, value: unknown): HighToLowParameters[S] {
  const at = `${DESCRIPTORS[stage].id}@1 parameters`;
  const p = record(value ?? {}, at);
  if (stage === "source") {
    exactKeys(p, ["material", "seed", "amplitude", "edge"], at);
    if (!HIGH_TO_LOW_MATERIALS.includes(p.material as HighToLowMaterial)) throw new Error(`${at}.material must be one of ${HIGH_TO_LOW_MATERIALS.join(", ")}`);
    return {
      material: p.material as HighToLowMaterial, seed: integer(p.seed ?? 0, 0, 2147483647, `${at}.seed`),
      amplitude: number(p.amplitude ?? 0.008, 0.001, 0.1, `${at}.amplitude`), edge: number(p.edge ?? 0.012, 0.004, 0.1, `${at}.edge`),
    } as HighToLowParameters[S];
  }
  if (stage === "simplify") {
    exactKeys(p, ["triangles"], at);
    return { triangles: integer(p.triangles, 16, 200000, `${at}.triangles`) } as HighToLowParameters[S];
  }
  exactKeys(p, ["size", "samples", "margin", "occlusion", "channel", "maps"], at);
  const size = integer(p.size, 16, 2048, `${at}.size`);
  if (size & (size - 1)) throw new Error(`${at}.size must be a power of two`);
  const channel = (p.channel ?? "uv1") as HighToLowChannel;
  if (!HIGH_TO_LOW_CHANNELS.includes(channel)) throw new Error(`${at}.channel must be one of ${HIGH_TO_LOW_CHANNELS.join(", ")}`);
  const requested = p.maps ?? (channel === "unique" ? UNIQUE_MAPS : ["normal", "occlusion"]);
  if (!Array.isArray(requested) || requested.some((kind) => !HIGH_TO_LOW_MAPS.includes(kind)) || new Set(requested).size !== requested.length) {
    throw new Error(`${at}.maps must be distinct entries of ${HIGH_TO_LOW_MAPS.join(", ")}`);
  }
  // Canonical order, so the same set always hashes the same.
  const maps = HIGH_TO_LOW_MAPS.filter((kind) => requested.includes(kind));
  if (!maps.includes("normal")) throw new Error(`${at}.maps must include normal`);
  if (channel === "unique" && maps.join() !== UNIQUE_MAPS.join()) throw new Error(`${at}.maps must be ${UNIQUE_MAPS.join(", ")} on a unique unwrap`);
  if (typeof (p.occlusion ?? true) !== "boolean") throw new Error(`${at}.occlusion must be true or false`);
  return {
    size, samples: integer(p.samples ?? 4, 1, 64, `${at}.samples`), margin: integer(p.margin ?? 2, 1, 16, `${at}.margin`),
    occlusion: (p.occlusion ?? true) as boolean, channel, maps,
  } as HighToLowParameters[S];
}

/** Run one stage of high_to_low.py through external.blender.script@1 and store its GLB. */
async function executeStage(stage: HighToLowStage, root: string, invocation: { parameters: unknown; inputs: Record<string, unknown> }): Promise<AssetOperationResult> {
  const parameters = normalizeHighToLowParameters(stage, invocation.parameters);
  const recipe = await readBlenderRecipeSource("high_to_low.py");
  const files: Record<string, Uint8Array> = { "high_to_low.py": recipe.bytes };
  const inputs: { script: BlenderSpecInput } & Record<string, BlenderSpecInput> = { script: { path: "high_to_low.py", sha256: recipe.sha256 } };
  for (const port of stage === "bake" ? ["source", "mesh"] : ["mesh"]) {
    const bytes = new Uint8Array(await resolveAssetObject(root, invocation.inputs[port] as AssetRef));
    files[`input-${port}.glb`] = bytes;
    inputs[port] = { path: `input-${port}.glb`, sha256: sha256Bytes(bytes) };
  }
  if (stage === "bake") {
    const lodBake = await readBlenderRecipeSource("lod_bake.py");
    files["lod_bake.py"] = lodBake.bytes;
    inputs.lodbake = { path: "lod_bake.py", sha256: lodBake.sha256 };
  }
  const workspace = await mkdtemp(path.join(os.tmpdir(), `high-to-low-${stage}-`));
  try {
    const spec = blenderScriptSpec({
      assetId: `high-to-low.${stage}`, blenderVersion: recipe.blenderVersion, output: `${stage}-output.glb`,
      arguments: { schemaVersion: 1, stage, ...parameters }, inputs,
    });
    const { glb, observations } = await runBlenderRecipe(root, { workspace, spec, files, kind: "mesh" });
    return { outputs: { [OUTPUT_PORT[stage]]: glb }, observations: observations as CanonicalJsonObject };
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

/**
 * The `runAssetOperation` registration of one stage. Its implementation identity names the Blender sources the
 * stage runs and the Blender release, so a change to either re-executes it.
 */
export async function createHighToLowRegistration(stage: HighToLowStage): Promise<AssetOperationRunRegistration> {
  const recipe = await readBlenderRecipeSource("high_to_low.py");
  const lodBake = stage === "bake" ? await readBlenderRecipeSource("lod_bake.py") : undefined;
  return {
    descriptor: DESCRIPTORS[stage],
    implementation: {
      id: "asset-tooling.high-to-low", version: "1", recipe: HIGH_TO_LOW_RECIPE, blender: recipe.blenderVersion,
      script: recipe.sha256, ...(lodBake ? { lodBake: lodBake.sha256 } : {}),
    },
    execute: (root, invocation) => executeStage(stage, root, invocation as { parameters: unknown; inputs: Record<string, unknown> }),
  };
}

/** Every stage's registration, in HIGH_TO_LOW_STAGES order. */
export const createHighToLowRegistrations = () => Promise.all(HIGH_TO_LOW_STAGES.map(createHighToLowRegistration));

/**
 * workflow-editor's palette entries for the module: node templates and executor registrations
 * (createAssetOperationWorkflowExecutor), so a source -> simplify -> bake chain is a workflow, not new code.
 */
export async function highToLowWorkflowEntries() {
  const runs = await createHighToLowRegistrations();
  return {
    templates: createAssetOperationWorkflowNodeTemplates(runs.map((run) => run.descriptor)),
    registrations: runs.map((run) => ({ operation: run.descriptor, execute: (root: string, invocation: unknown, context?: unknown) => run.execute(root, invocation as never, context) })),
  };
}

/**
 * Run one stage through `runAssetOperation` (a hit reuses the cached result): its parameters normalized, its inputs
 * by port (`mesh`, and `source` for the bake). Returns the output GLB, the recipe's observations and the cache status.
 */
export async function runHighToLow<S extends HighToLowStage>(root: string, stage: S, { parameters, inputs }: {
  parameters: Partial<HighToLowParameters[S]> & Record<string, unknown>; inputs: S extends "bake" ? { source: AssetRef; mesh: AssetRef } : { mesh: AssetRef };
}, options: RunAssetOperationOptions = {}) {
  const run = await runAssetOperation(root, await createHighToLowRegistration(stage), { parameters: normalizeHighToLowParameters(stage, parameters), inputs }, options);
  return { asset: run.result.outputs[OUTPUT_PORT[stage]] as AssetRef, observations: run.result.observations, status: run.status };
}

/** The environment variable that makes a kit build write its high-to-low pieces' triptychs (highToLowTriptych). */
export const HIGH_TO_LOW_REVIEW_ENV = "ASSET_TOOLING_HIGH_TO_LOW_REVIEW";

/**
 * The triptych review (docs/high-to-low.md#the-triptych-review) built in: scripts/review-triptych.py renders `source`
 * (a GLB, or a recipe mode's own arguments) and `game` (the baked GLB before the KTX2 pass) at the Greyhaven game
 * camera and at eye level, and scripts/review-triptych-sheet.py lays out the sheets and measures the image error.
 * Returns the metrics (silhouette IoU and colour difference per look, view and column).
 */
export async function highToLowTriptych({ out, name, game, source, mode = [], normalSpace = "object", log = () => {} }: {
  out: string; name: string; game: string; source?: string; mode?: string[]; normalSpace?: "object" | "tangent"; log?: (line: string) => void;
}) {
  await mkdir(out, { recursive: true });
  const blender = process.env.ASSET_TOOLING_BLENDER;
  if (!blender) throw new Error("the triptych review needs ASSET_TOOLING_BLENDER (Blender 5.2.2)");
  const args = source ? ["files", "--source", source, "--game", game] : [...mode, "--game", game];
  log(`triptych ${name}: scripts/review-triptych.py ${args[0]}`);
  const render = Bun.spawnSync([blender, "-b", "--factory-startup", "-P", path.join(ROOT, "scripts/review-triptych.py"), "--", ...args, "--out", out, "--normal-space", normalSpace, "--name", name], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  if (render.exitCode !== 0) throw new Error(`review-triptych.py failed for ${name}: ${render.stderr.toString().slice(-2000)}${render.stdout.toString().slice(-2000)}`);
  const sheet = Bun.spawnSync(["python3", path.join(ROOT, "scripts/review-triptych-sheet.py"), out], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  if (sheet.exitCode !== 0) throw new Error(`review-triptych-sheet.py failed for ${name}: ${sheet.stderr.toString().slice(-2000)}`);
  return JSON.parse(await readFile(path.join(out, `${name}.metrics.json`), "utf8")) as { metrics: Record<string, Record<string, Record<string, { iou: number; colourDifference: number }>>> };
}
