// Octahedral impostors (#1060, docs/impostors.md): the last level of the trees, pines and bushes a game draws in
// numbers. `mesh.impostor.octahedral@1` is a registered operation, one run of adapters/blender/lod_impostor.py's
// `octahedral` mode on a GLB, so a kit build runs it through runAssetOperation (cached by its build identity) and
// workflow-editor offers it in its palette (impostorWorkflowEntries), chained after any mesh step: a grown tree
// (#1039) is baked as it is, with no change here.
//
// The output keeps the piece's node and frame. Its material carries the atlas: albedo and coverage as base colour,
// the object-space normal and the depth as the normal texture, the translucency in the metallic-roughness texture's
// red, and `extras.octahedralImpostor` (the octahedral-impostor-v1 layout, OCTAHEDRAL_IMPOSTOR_SCHEMA) so render-engine
// and three-lighting can rebuild any view. Its geometry is a fallback for a renderer that does not know the layout.
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { NodeIO, type Material } from "@gltf-transform/core";
import { runAssetOperation, resolveAssetObject, storeAssetObject, type AssetOperationRunRegistration, type RunAssetOperationOptions } from "./asset-store.js";
import { blenderScriptSpec, runBlenderRecipe } from "./blender-recipe-run.js";
import { executeGltfProductionImportOperation } from "./gltf-production-operations.js";
import { readBlenderRecipeSource } from "./blender-recipe-source.js";
import { sha256Bytes } from "./hash.js";
import { createAssetOperationRegistry, type AssetOperationResult, type AssetRef, type CanonicalJsonObject } from "./operations.js";
import { createAssetOperationWorkflowNodeTemplates } from "./workflow-operations.js";
import { HIGH_TO_LOW_EXTRAS } from "./high-to-low.js";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
export const OCTAHEDRAL_IMPOSTOR_RECIPE = "lod-impostor-octahedral-v1";
export const OCTAHEDRAL_IMPOSTOR_SCHEMA = "octahedral-impostor-v1";
/** `hemi-octahedral`: views over the upper hemisphere (trees, bushes); `octahedral`: the whole sphere (rocks seen from above). */
export const OCTAHEDRAL_IMPOSTOR_LAYOUTS = ["hemi-octahedral", "octahedral"] as const;
export type OctahedralImpostorLayout = (typeof OCTAHEDRAL_IMPOSTOR_LAYOUTS)[number];
export const OCTAHEDRAL_IMPOSTOR_FRAMES = [4, 8, 16, 32] as const;
export const OCTAHEDRAL_IMPOSTOR_CELLS = [16, 32, 64, 128, 256] as const;
/** The material extra that carries the layout (glTF has no field for it). */
export const OCTAHEDRAL_IMPOSTOR_EXTRA = "octahedralImpostor";

export type OctahedralImpostorParameters = {
  layout: OctahedralImpostorLayout; frames: number; cell: number; samples: number; dilate: number; translucency: number; material: string;
};

/** The layout a renderer reads: where the views are, what each map holds, and how to place them. */
export type OctahedralImpostorDescriptor = {
  schema: typeof OCTAHEDRAL_IMPOSTOR_SCHEMA;
  layout: OctahedralImpostorLayout;
  /** Views per side: frames x frames frames. */
  frames: number;
  /** Each frame's edge, px; the atlas is frames x frameSize square. */
  frameSize: number;
  atlasSize: number;
  /** The bounding sphere every frame covers, in the mesh node's own frame (metres, glTF +Y up). */
  center: number[];
  radius: number;
  /** Where the depth's 0 and 1 lie along each frame's view, metres from the centre. */
  depthRange: [number, number];
  view: string;
  maps: Record<"albedo" | "normal" | "depth" | "translucency", { texture: string; channels: string; encoding: string }>;
  fallback: string;
};

const VIEW_RULE = "Frame (col, row), row 0 at the top of the atlas, shows the piece orthographically along the unit vector "
  + "towards the viewer: with u = 2 (col + 0.5) / frames - 1 and v = 2 (row + 0.5) / frames - 1, hemi-octahedral takes "
  + "x = (u + v) / 2, z = (u - v) / 2, y = 1 - |x| - |z|; octahedral takes x = u, z = v, y = 1 - |u| - |v|, and below the "
  + "equator (y < 0) x = (1 - |v|) sign(u), z = (1 - |u|) sign(v); then normalised. The frame's right is "
  + "normalize(cross(+Y, view)) and its up cross(view, right); the frame spans center +- radius along both, left to "
  + "right and top to bottom. To draw a view, find its position on the grid (the inverse mapping) and blend the "
  + "nearest frames, each sampled where the view's ray meets the surface its depth gives.";

/** The octahedral-impostor-v1 descriptor of a bake, from the recipe's observations. */
export function octahedralImpostorDescriptor(observed: { layout: string; frames: number; frameSize: number; atlasSize: number; center: number[]; radius: number }): OctahedralImpostorDescriptor {
  const { layout, frames, frameSize, atlasSize, center, radius } = observed;
  if (!OCTAHEDRAL_IMPOSTOR_LAYOUTS.includes(layout as OctahedralImpostorLayout)) throw new Error(`unknown impostor layout '${layout}'`);
  return {
    schema: OCTAHEDRAL_IMPOSTOR_SCHEMA, layout: layout as OctahedralImpostorLayout, frames, frameSize, atlasSize, center, radius,
    depthRange: [-radius, radius], view: VIEW_RULE,
    maps: {
      albedo: { texture: "baseColorTexture", channels: "rgb a", encoding: "sRGB base colour; alpha the coverage, cut out at 0.5" },
      normal: { texture: "normalTexture", channels: "rgb", encoding: "the shading normal in the mesh node's frame (glTF +Y up), n * 0.5 + 0.5, linear" },
      depth: { texture: "normalTexture", channels: "a", encoding: "0.5 + dot(p - center, view) / (2 * radius), linear: 1 nearest the viewer" },
      translucency: { texture: "metallicRoughnessTexture", channels: "r", encoding: `0..1, linear, at half the atlas's size (${atlasSize / 2} px): the leaves' and needles' translucency, 0 on bark; green is roughness, blue metalness` },
    },
    fallback: "The node's mesh: four single-sided quads through the centre, each perpendicular to and showing the frame nearest one of +X, -X, +Z and -Z, for a renderer that does not read this layout.",
  };
}

/** The descriptor a material carries, if it is an octahedral impostor's. */
export const readOctahedralImpostor = (material: Material) =>
  (material.getExtras() as Record<string, unknown>)[OCTAHEDRAL_IMPOSTOR_EXTRA] as OctahedralImpostorDescriptor | undefined;

const GLB_PORT = { assetKinds: ["mesh", "scene"], mediaTypes: ["model/gltf-binary"], cardinality: "single", required: true } as const;
const REGISTRY = createAssetOperationRegistry([{
  schemaVersion: 1, id: "mesh.impostor.octahedral", version: "1", category: "mesh.impostor",
  label: "Octahedral impostor",
  description: "Bake a mesh (one mesh node) into Brucks' octahedral impostor: frames x frames orthographic views over the upper hemisphere (hemi-octahedral, trees and bushes) or the whole sphere (octahedral, rocks seen from above) in one atlas of albedo and coverage, object-space normals with depth, and translucency, rendered with Cycles. The output keeps the node and its frame, carries the layout as material extras (octahedral-impostor-v1) and four quads for renderers that do not read it.",
  inputs: [{ id: "mesh", label: "Mesh (GLB)", ...GLB_PORT }],
  outputs: [{ id: "impostor", label: "Impostor (GLB)", ...GLB_PORT }],
  parameterSchema: {
    type: "object", additionalProperties: false, required: [],
    properties: {
      layout: { type: "string", enum: [...OCTAHEDRAL_IMPOSTOR_LAYOUTS], default: "hemi-octahedral" },
      frames: { type: "integer", enum: [...OCTAHEDRAL_IMPOSTOR_FRAMES], default: 16, description: "Views per side." },
      cell: { type: "integer", enum: [...OCTAHEDRAL_IMPOSTOR_CELLS], default: 32, description: "Each view's edge, px; frames x cell is at most 4096." },
      samples: { type: "integer", minimum: 1, maximum: 256, default: 16 },
      dilate: { type: "integer", minimum: 0, maximum: 64, default: 4, description: "Texels each map's colour spreads past the cut-out edge, within its frame." },
      translucency: { type: "number", minimum: 0, maximum: 1, default: 1, description: "The translucency of every cut-out material (leaves, needles); opaque ones take 0." },
      material: { type: "string", minLength: 1, default: "Impostor" },
    },
  },
}]);

export const OCTAHEDRAL_IMPOSTOR_OPERATION = REGISTRY.get("mesh.impostor.octahedral", "1")!;
export const IMPOSTOR_OPERATIONS = REGISTRY.list();

function integerFrom(value: unknown, allowed: readonly number[], location: string) {
  if (typeof value !== "number" || !allowed.includes(value)) throw new Error(`${location} must be one of ${allowed.join(", ")}`);
  return value;
}

/** The parameters checked against the schema with every default filled: what the build identity hashes. */
export function normalizeOctahedralImpostorParameters(value: unknown): OctahedralImpostorParameters {
  const at = "mesh.impostor.octahedral@1 parameters";
  if (value !== undefined && (typeof value !== "object" || value === null || Array.isArray(value))) throw new Error(`${at} must be an object`);
  const p = (value ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(p)) if (!["layout", "frames", "cell", "samples", "dilate", "translucency", "material"].includes(key)) throw new Error(`${at} has no parameter '${key}'`);
  const layout = (p.layout ?? "hemi-octahedral") as OctahedralImpostorLayout;
  if (!OCTAHEDRAL_IMPOSTOR_LAYOUTS.includes(layout)) throw new Error(`${at}.layout must be one of ${OCTAHEDRAL_IMPOSTOR_LAYOUTS.join(", ")}`);
  const frames = integerFrom(p.frames ?? 16, OCTAHEDRAL_IMPOSTOR_FRAMES, `${at}.frames`);
  const cell = integerFrom(p.cell ?? 32, OCTAHEDRAL_IMPOSTOR_CELLS, `${at}.cell`);
  if (frames * cell > 4096) throw new Error(`${at}: frames x cell is ${frames * cell} px, more than 4096`);
  const samples = p.samples ?? 16, dilate = p.dilate ?? 4, translucency = p.translucency ?? 1, material = p.material ?? "Impostor";
  if (typeof samples !== "number" || !Number.isInteger(samples) || samples < 1 || samples > 256) throw new Error(`${at}.samples must be an integer in 1..256`);
  if (typeof dilate !== "number" || !Number.isInteger(dilate) || dilate < 0 || dilate > 64) throw new Error(`${at}.dilate must be an integer in 0..64`);
  if (typeof translucency !== "number" || !(translucency >= 0 && translucency <= 1)) throw new Error(`${at}.translucency must be a number in 0..1`);
  if (typeof material !== "string" || !material) throw new Error(`${at}.material must be a name`);
  return { layout, frames, cell, samples, dilate, translucency, material };
}

/** The bake's output with its material marked: object-space normals and the impostor's layout. */
async function markImpostor(root: string, glb: AssetRef, descriptor: OctahedralImpostorDescriptor) {
  const io = new NodeIO();
  const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, glb)));
  const materials = document.getRoot().listMaterials();
  if (materials.length !== 1) throw new Error(`an impostor has one material, found ${materials.length}`);
  materials[0]!.setExtras({ ...materials[0]!.getExtras(), ...HIGH_TO_LOW_EXTRAS, [OCTAHEDRAL_IMPOSTOR_EXTRA]: descriptor });
  return (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "mesh", mediaType: "model/gltf-binary" })).asset;
}

async function execute(root: string, invocation: { parameters: unknown; inputs: Record<string, unknown> }): Promise<AssetOperationResult> {
  const parameters = normalizeOctahedralImpostorParameters(invocation.parameters);
  const recipe = await readBlenderRecipeSource("lod_impostor.py");
  const source = new Uint8Array(await resolveAssetObject(root, invocation.inputs.mesh as AssetRef));
  const workspace = await mkdtemp(path.join(os.tmpdir(), "impostor-octahedral-"));
  try {
    const spec = blenderScriptSpec({
      assetId: "mesh.impostor.octahedral", blenderVersion: recipe.blenderVersion, output: "impostor.glb",
      arguments: { schemaVersion: 1, mode: "octahedral", ...parameters },
      inputs: { script: { path: "lod_impostor.py", sha256: recipe.sha256 }, source: { path: "source.glb", sha256: sha256Bytes(source) } },
    });
    const { glb, observations } = await runBlenderRecipe(root, { workspace, spec, files: { "lod_impostor.py": recipe.bytes, "source.glb": source } });
    const observed = observations as { impostor: Parameters<typeof octahedralImpostorDescriptor>[0] };
    const descriptor = octahedralImpostorDescriptor(observed.impostor);
    return { outputs: { impostor: await markImpostor(root, glb, descriptor) }, observations: { ...(observations as CanonicalJsonObject), impostor: descriptor as unknown as CanonicalJsonObject } };
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

/** The `runAssetOperation` registration: its identity names lod_impostor.py and the Blender release, so a change to either re-executes it. */
export async function createOctahedralImpostorRegistration(): Promise<AssetOperationRunRegistration> {
  const recipe = await readBlenderRecipeSource("lod_impostor.py");
  return {
    descriptor: OCTAHEDRAL_IMPOSTOR_OPERATION,
    implementation: { id: "asset-tooling.impostor", version: "1", recipe: OCTAHEDRAL_IMPOSTOR_RECIPE, blender: recipe.blenderVersion, script: recipe.sha256 },
    execute: (root, invocation) => execute(root, invocation as { parameters: unknown; inputs: Record<string, unknown> }),
  };
}

/** workflow-editor's palette entry: the node template and its executor registration. */
export async function impostorWorkflowEntries() {
  const run = await createOctahedralImpostorRegistration();
  return {
    templates: createAssetOperationWorkflowNodeTemplates([run.descriptor]),
    registrations: [{ operation: run.descriptor, execute: (root: string, invocation: unknown, context?: unknown) => run.execute(root, invocation as never, context) }],
  };
}

/**
 * Bake `mesh` through `runAssetOperation` (a hit reuses the cached result). Returns the impostor GLB, its layout
 * (octahedral-impostor-v1), the recipe's observations and the cache status.
 */
export async function runOctahedralImpostor(root: string, { parameters, mesh }: { parameters: Partial<OctahedralImpostorParameters>; mesh: AssetRef }, options: RunAssetOperationOptions = {}) {
  const run = await runAssetOperation(root, await createOctahedralImpostorRegistration(), { parameters: normalizeOctahedralImpostorParameters(parameters), inputs: { mesh } }, options);
  const observations = run.result.observations as CanonicalJsonObject & { impostor: OctahedralImpostorDescriptor };
  return { asset: run.result.outputs.impostor as AssetRef, descriptor: observations.impostor, observations, status: run.status };
}

/** The environment variable that makes a kit build write its impostors' gate (impostorGate) into a directory. */
export const IMPOSTOR_REVIEW_ENV = "ASSET_TOOLING_IMPOSTOR_REVIEW";

export type ImpostorGateResult = {
  name: string; distance: number; pixels: number; flip: number; baselineFlip?: number;
  views: { bearing: number; height: number; flip: number; baselineFlip?: number }[];
};

/**
 * The gate (docs/impostors.md#the-gate): scripts/review-impostor.py renders `source` (LOD0) and rebuilds `impostor`
 * from its atlas from 8 views at `distance` metres, at the kit LOD policy's reference field of view, and scores them
 * with FLIP (and `baseline`, another level, the same way). GLBs before the KTX2 pass. Returns the scores.
 */
export async function impostorGate({ out, name, source, impostor, distance, baseline, log = () => {} }: {
  out: string; name: string; source: string; impostor: string; distance: number; baseline?: string; log?: (line: string) => void;
}): Promise<ImpostorGateResult> {
  await mkdir(out, { recursive: true });
  const blender = process.env.ASSET_TOOLING_BLENDER;
  if (!blender) throw new Error("the impostor gate needs ASSET_TOOLING_BLENDER (Blender 5.2.2)");
  log(`impostor gate ${name}: scripts/review-impostor.py at ${distance} m`);
  const args = ["--source", source, "--impostor", impostor, "--distance", String(distance), "--out", out, "--name", name, ...(baseline ? ["--baseline", baseline] : [])];
  const run = Bun.spawnSync([blender, "-b", "--factory-startup", "--python-exit-code", "1", "-P", path.join(ROOT, "scripts/review-impostor.py"), "--", ...args], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  if (run.exitCode !== 0) throw new Error(`review-impostor.py failed for ${name}: ${run.stderr.toString().slice(-2000)}${run.stdout.toString().slice(-2000)}`);
  return JSON.parse(await readFile(path.join(out, `${name}.impostor.json`), "utf8")) as ImpostorGateResult;
}

/** An object-space normal map needs no tangents (docs/high-to-low.md), so the impostor's quads carry none. */
export const IMPOSTOR_VALIDATOR_WARNINGS = ["MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"];

/** How a kit descriptor states its impostor level (`impostorRule`), beside each piece's `impostor` layout. */
export const IMPOSTOR_LEVEL_RULE = "The last level, variant `impostor`, is an octahedral impostor (#1060, docs/impostors.md): the piece's "
  + "`impostor` (octahedral-impostor-v1) names its atlas's layout, frames, bounding sphere and maps, as does its material's "
  + "extras.octahedralImpostor. Draw it as one camera-facing quad over that sphere, blending the nearest frames, lit per pixel "
  + "from its object-space normals with its translucency; a renderer that does not read the layout draws the level's own "
  + "four quads, which show the frames nearest +X, -X, +Z and -Z.";

/**
 * A kit piece's impostor level: `mesh.impostor.octahedral@1` on its placed LOD0 (`lod0`, its textures still PNG or
 * JPEG), imported through scene.import.gltf@2. With IMPOSTOR_REVIEW_ENV set it also runs the gate at `distance`
 * against LOD0, and against `baseline` (the level before) when given, writing into that directory.
 */
export async function buildKitImpostor(root: string, { key, lod0, parameters, distance, baseline, wind = false, log = () => {} }: {
  key: string; lod0: AssetRef; parameters: Partial<OctahedralImpostorParameters>; distance: number; baseline?: AssetRef;
  /** Give every vertex a zero `_WIND` (VEC4, normalized UNSIGNED_BYTE), for a kit whose every level carries one: at that distance the impostor stands still. */
  wind?: boolean; log?: (line: string) => void;
}) {
  const normalized = normalizeOctahedralImpostorParameters(parameters);
  log(`impostor ${key}: mesh.impostor.octahedral@1, ${normalized.frames} x ${normalized.frames} views of ${normalized.cell} px`);
  const run = await runOctahedralImpostor(root, { parameters: normalized, mesh: lod0 });
  let baked = run.asset;
  if (wind) {
    const io = new NodeIO();
    const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, baked)));
    const buffer = document.getRoot().listBuffers()[0] ?? document.createBuffer();
    for (const primitive of document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())) {
      const count = primitive.getAttribute("POSITION")!.getCount();
      primitive.setAttribute("_WIND", document.createAccessor().setType("VEC4").setArray(new Uint8Array(count * 4)).setNormalized(true).setBuffer(buffer));
    }
    baked = (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "mesh", mediaType: "model/gltf-binary" })).asset;
  }
  const imported = await executeGltfProductionImportOperation(root, { inputs: { source: baked }, parameters: { policy: { allowedValidatorWarnings: IMPOSTOR_VALIDATOR_WARNINGS } } });
  const asset = imported.outputs.output as AssetRef;
  if (!asset || Array.isArray(asset)) throw new Error(`${key}: the impostor's import returned no single output`);
  const document = await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, asset)));
  const review = process.env[IMPOSTOR_REVIEW_ENV];
  let gate: ImpostorGateResult | undefined;
  if (review) {
    await mkdir(review, { recursive: true });
    const file = async (suffix: string, ref: AssetRef) => {
      const at = path.join(review, `${key}.${suffix}.glb`);
      await writeFile(at, new Uint8Array(await resolveAssetObject(root, ref)));
      return at;
    };
    gate = await impostorGate({
      out: review, name: key, source: await file("lod0", lod0), impostor: await file("impostor", asset), distance,
      ...(baseline ? { baseline: await file("baseline", baseline) } : {}), log,
    });
  }
  return { asset, document, observations: run.observations, descriptor: run.descriptor, status: run.status, ...(gate ? { gate } : {}) };
}
