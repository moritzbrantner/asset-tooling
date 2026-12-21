// Guided 2D decals (#140, 2D application; #135 surfaces): a decal's opacity and shape come from a saved guide, either a
// painted mask or an externally drawn polyline, instead of numeric shape parameters. See docs/guided-decals.md.
//
// A recipe is data: a fill pipeline (one existing generator, then existing single-image transforms), one named guide,
// an optional mask pipeline over that guide (existing filters only), and a canvas size. The build runs every stage as
// the registered asset operation it already is and applies the final mask with image.mask.apply@1, so this module adds
// no image, curve or raster kernel: a polyline becomes an SVG stroke for image.vector.rasterize@1, whose coverage
// image.channel.extract@1 turns into a mask. Guides are verified by SHA-256 and byte length before anything runs, never
// modified, and enter the object store by content, so a guide's file path is never part of an output's identity.
import { canonicalJson } from "./canonical.js";
import { resolveAssetObject, storeAssetObject } from "./asset-store.js";
import { sha256Bytes } from "./hash.js";
import { parseRgba8Image, RGBA8_IMAGE_MEDIA_TYPE } from "./image-rgba8.js";
import { createAssetRef, type AssetOperationBuildIdentity, type AssetRef, type CanonicalJsonObject } from "./operations.js";
import { createTileableTextureOperationBuildIdentity, executeTileableTextureOperation } from "./procedural-texture-operations.js";
import {
  createImageBlurOperationBuildIdentity, createImageConvolveOperationBuildIdentity, createImageGrayscaleOperationBuildIdentity,
  createImageLevelsOperationBuildIdentity, createImageThresholdOperationBuildIdentity, executeImageBlurOperation, executeImageConvolveOperation,
  executeImageGrayscaleOperation, executeImageLevelsOperation, executeImageThresholdOperation,
} from "./image-filter-operations.js";
import { createScalarColorRampOperationBuildIdentity, executeScalarColorRampOperation } from "./image-color-ramp-operations.js";
import {
  createImageMaskApplyOperationBuildIdentity, createImageMorphologyOperationBuildIdentity, executeImageMaskApplyOperation, executeImageMorphologyOperation,
} from "./image-advanced-operations.js";
import { createImageFlipOperationBuildIdentity, executeImageFlipOperation } from "./image-operations.js";
import { createImageChannelExtractOperationBuildIdentity, executeImageChannelExtractOperation } from "./image-channel-operations.js";
import { createVectorRasterizeOperationBuildIdentity, executeVectorRasterizeOperation } from "./vector-rasterize-operations.js";

export const GUIDED_DECAL_RECIPE_SCHEMA = "guided-decal-recipe-v1";
export const DECAL_GUIDE_POLYLINE_SCHEMA = "decal-guide-polyline-v1";
/**
 * The only space a decal guide may declare: the decal canvas in pixels, x right, y down, origin at the canvas's top-left
 * corner, pixel (i, j) covering [i, i + 1) × [j, j + 1) with its centre at (i + ½, j + ½). A mask guide has exactly the
 * canvas's size (one guide pixel per decal pixel, no resampling); polyline points lie within [0, width] × [0, height].
 */
export const DECAL_GUIDE_SPACE = "decal-pixels";
export const MAX_DECAL_SIZE = 1024;
export const MAX_DECAL_GUIDE_BYTES = 8 * 1024 * 1024;
export const MAX_POLYLINE_POINTS = 256;
export const MAX_PIPELINE_STEPS = 8;
export const MAX_STROKE_WIDTH = 128;

type Json = CanonicalJsonObject;
type Invocation = { parameters?: unknown; inputs?: unknown };
type Executor = (root: string, invocation: Invocation) => Promise<{ outputs: Record<string, unknown>; observations?: unknown }>;
type IdentityFactory = (root: string, invocation: Invocation) => Promise<AssetOperationBuildIdentity>;
type Stage = { operation: string; identity: IdentityFactory; execute: Executor };

const stage = (operation: string, identity: unknown, execute: unknown): Stage =>
  ({ operation, identity: identity as IdentityFactory, execute: execute as Executor });
/** Generators a fill pipeline may start with; each makes a `width` × `height` image from parameters alone. */
const GENERATORS: Record<string, Stage> = {
  "image.procedural.texture.tileable-noise": stage("image.procedural.texture.tileable-noise", createTileableTextureOperationBuildIdentity, executeTileableTextureOperation),
};
/** Single-image transforms that keep the canvas size; a step's `operation` names one of these. */
const MASK_TRANSFORMS: Record<string, Stage> = {
  "image.blur": stage("image.blur", createImageBlurOperationBuildIdentity, executeImageBlurOperation),
  "image.threshold": stage("image.threshold", createImageThresholdOperationBuildIdentity, executeImageThresholdOperation),
  "image.levels": stage("image.levels", createImageLevelsOperationBuildIdentity, executeImageLevelsOperation),
  "image.convolve": stage("image.convolve", createImageConvolveOperationBuildIdentity, executeImageConvolveOperation),
  "image.morphology": stage("image.morphology", createImageMorphologyOperationBuildIdentity, executeImageMorphologyOperation),
  "image.flip": stage("image.flip", createImageFlipOperationBuildIdentity, executeImageFlipOperation),
};
const FILL_TRANSFORMS: Record<string, Stage> = {
  ...MASK_TRANSFORMS,
  "image.grayscale": stage("image.grayscale", createImageGrayscaleOperationBuildIdentity, executeImageGrayscaleOperation),
  "image.scalar.color-ramp": stage("image.scalar.color-ramp", createScalarColorRampOperationBuildIdentity, executeScalarColorRampOperation),
};
export const GUIDED_DECAL_GENERATORS = Object.freeze(Object.keys(GENERATORS));
export const GUIDED_DECAL_FILL_TRANSFORMS = Object.freeze(Object.keys(FILL_TRANSFORMS));
export const GUIDED_DECAL_MASK_TRANSFORMS = Object.freeze(Object.keys(MASK_TRANSFORMS));

export type DecalStep = { operation: string; parameters: Json };
export type DecalGuide =
  | { kind: "mask"; space: typeof DECAL_GUIDE_SPACE; file: string; sha256: string; bytes: number; width: number; height: number }
  | { kind: "polyline"; space: typeof DECAL_GUIDE_SPACE; file: string; sha256: string; bytes: number };
export type DecalShape = { guide: string; strokeWidth?: number; steps: DecalStep[] };
export type GuidedDecalRecipe = {
  schema: typeof GUIDED_DECAL_RECIPE_SCHEMA; id: string; width: number; height: number;
  fill: DecalStep[]; guides: Record<string, DecalGuide>; shape: DecalShape;
};
export type LoadedDecalGuide =
  | { kind: "mask"; sha256: string; bytes: Uint8Array }
  | { kind: "polyline"; sha256: string; points: [number, number][] };

type Obj = Record<string, unknown>;
const fail = (message: string): never => { throw new Error(message); };
function object(value: unknown, where: string, keys: readonly string[], required: readonly string[] = keys): Obj {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(`${where} must be a JSON object`);
  for (const key of Object.keys(value as Obj)) if (!keys.includes(key)) fail(`${where} has unknown field '${key}'`);
  for (const key of required) if (!Object.hasOwn(value as Obj, key)) fail(`${where} is missing '${key}'`);
  return value as Obj;
}
function integer(value: unknown, where: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) fail(`${where} must be an integer in ${min}..${max}`);
  return value as number;
}
const TOKEN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PORTABLE = /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/;

function steps(value: unknown, where: string, allowed: Record<string, Stage>, min: number): DecalStep[] {
  if (!Array.isArray(value) || value.length < min || value.length > MAX_PIPELINE_STEPS) fail(`${where} must list ${min}..${MAX_PIPELINE_STEPS} steps`);
  return (value as unknown[]).map((raw, i) => {
    const v = object(raw, `${where}[${i}]`, ["operation", "parameters"]);
    const table = i === 0 && allowed === FILL_TRANSFORMS ? GENERATORS : allowed;
    if (typeof v.operation !== "string" || !Object.hasOwn(table, v.operation)) {
      fail(`${where}[${i}].operation must be one of ${Object.keys(table).join(", ")}`);
    }
    object(v.parameters, `${where}[${i}].parameters`, Object.keys(v.parameters as Obj));
    return { operation: v.operation as string, parameters: structuredClone(v.parameters) as Json };
  });
}

function guide(value: unknown, where: string, width: number, height: number): DecalGuide {
  const kind = (value as Obj | null)?.kind;
  if (kind !== "mask" && kind !== "polyline") fail(`${where}.kind must be mask or polyline`);
  const v = object(value, where, kind === "mask" ? ["kind", "space", "file", "sha256", "bytes", "width", "height"] : ["kind", "space", "file", "sha256", "bytes"]);
  if (v.space !== DECAL_GUIDE_SPACE) fail(`${where}.space must be ${DECAL_GUIDE_SPACE}: a guide is never stretched from another space`);
  if (typeof v.file !== "string" || !PORTABLE.test(v.file) || v.file.split("/").some((part) => part === ".." || part === ".")) {
    fail(`${where}.file must be a portable relative path inside the recipe's folder`);
  }
  if (typeof v.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(v.sha256)) fail(`${where}.sha256 must be a lowercase hex SHA-256`);
  const pin = { space: DECAL_GUIDE_SPACE, file: v.file as string, sha256: v.sha256 as string, bytes: integer(v.bytes, `${where}.bytes`, 1, MAX_DECAL_GUIDE_BYTES) };
  if (kind === "polyline") return { kind, ...pin };
  const w = integer(v.width, `${where}.width`, 1, MAX_DECAL_SIZE), h = integer(v.height, `${where}.height`, 1, MAX_DECAL_SIZE);
  if (w !== width || h !== height) fail(`${where} is ${w}x${h} but the decal is ${width}x${height}: resample it explicitly before saving, it is never stretched`);
  return { kind, ...pin, width: w, height: h };
}

export function normalizeGuidedDecalRecipe(value: unknown): GuidedDecalRecipe {
  const v = object(value, "guided decal recipe", ["schema", "id", "width", "height", "fill", "guides", "shape"]);
  if (v.schema !== GUIDED_DECAL_RECIPE_SCHEMA) fail(`guided decal recipe schema must be ${GUIDED_DECAL_RECIPE_SCHEMA}`);
  if (typeof v.id !== "string" || !TOKEN.test(v.id) || v.id.length > 64) fail("guided decal recipe id must be a lowercase dashed token");
  const width = integer(v.width, "width", 1, MAX_DECAL_SIZE), height = integer(v.height, "height", 1, MAX_DECAL_SIZE);
  const fill = steps(v.fill, "fill", FILL_TRANSFORMS, 1);
  for (const key of ["width", "height"] as const) {
    if (fill[0]!.parameters[key] !== v[key]) fail(`fill[0].parameters.${key} must equal the decal ${key} (${v[key]})`);
  }
  const rawGuides = object(v.guides, "guides", Object.keys(v.guides as Obj));
  const guides: Record<string, DecalGuide> = {};
  for (const [name, raw] of Object.entries(rawGuides)) {
    if (!TOKEN.test(name)) fail(`guides.${name}: a guide name is a lowercase dashed token`);
    guides[name] = guide(raw, `guides.${name}`, width, height);
  }
  const s = object(v.shape, "shape", ["guide", "strokeWidth", "steps"], ["guide"]);
  if (typeof s.guide !== "string" || !guides[s.guide]) fail("shape.guide must name a declared guide");
  const declared = guides[s.guide as string]!;
  if (Object.keys(guides).length !== 1) fail("guides must declare exactly the shape's guide: an unused guide is an error");
  const shape: DecalShape = { guide: s.guide as string, steps: steps(s.steps ?? [], "shape.steps", MASK_TRANSFORMS, 0) };
  if (declared.kind === "polyline") shape.strokeWidth = integer(s.strokeWidth, "shape.strokeWidth", 1, MAX_STROKE_WIDTH);
  else if (s.strokeWidth !== undefined) fail("shape.strokeWidth applies to polyline guides only");
  return { schema: GUIDED_DECAL_RECIPE_SCHEMA, id: v.id as string, width, height, fill, guides, shape };
}

function parsePolyline(bytes: Uint8Array, where: string, width: number, height: number): [number, number][] {
  let value: unknown;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { return fail(`${where} is not UTF-8 JSON`); }
  const v = object(value, where, ["schema", "space", "units", "points"]);
  if (v.schema !== DECAL_GUIDE_POLYLINE_SCHEMA) fail(`${where}.schema must be ${DECAL_GUIDE_POLYLINE_SCHEMA}`);
  if (v.space !== DECAL_GUIDE_SPACE) fail(`${where}.space must be ${DECAL_GUIDE_SPACE}`);
  if (v.units !== "px") fail(`${where}.units must be px`);
  if (!Array.isArray(v.points) || v.points.length < 2 || v.points.length > MAX_POLYLINE_POINTS) fail(`${where}.points must hold 2..${MAX_POLYLINE_POINTS} points`);
  const points = (v.points as unknown[]).map((p, i) => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every((c) => typeof c === "number" && Number.isFinite(c))) fail(`${where}.points[${i}] must be two finite numbers`);
    const [x, y] = p as [number, number];
    if (x < 0 || x > width || y < 0 || y > height) fail(`${where}.points[${i}] lies outside the ${width}x${height} canvas`);
    return [x, y] as [number, number];
  });
  points.forEach((p, i) => { if (i > 0 && p[0] === points[i - 1]![0] && p[1] === points[i - 1]![1]) fail(`${where}.points[${i}] repeats the point before it`); });
  return points;
}

/**
 * Reads and verifies the recipe's guides before anything is generated: `read` receives the declared portable relative
 * path (resolved against the recipe's folder by the caller) and returns the bytes, or undefined when missing. Length,
 * SHA-256 and contents must match the declaration. Guides are only read.
 */
export function loadGuidedDecalGuides(recipeValue: unknown, read: (file: string) => Uint8Array | undefined): Record<string, LoadedDecalGuide> {
  const recipe = normalizeGuidedDecalRecipe(recipeValue), out: Record<string, LoadedDecalGuide> = {};
  for (const [name, declared] of Object.entries(recipe.guides)) {
    const where = `guide '${name}' (${declared.file})`, bytes = read(declared.file);
    if (bytes === undefined) fail(`${where} is missing`);
    if (bytes!.byteLength !== declared.bytes) fail(`${where} is ${bytes!.byteLength} bytes, declared ${declared.bytes}`);
    if (sha256Bytes(bytes!) !== declared.sha256) fail(`${where} does not match its declared sha256`);
    if (declared.kind === "polyline") {
      out[name] = { kind: "polyline", sha256: declared.sha256, points: parsePolyline(bytes!, where, recipe.width, recipe.height) };
      continue;
    }
    const image = parseRgba8Image(bytes!, { width: recipe.width, height: recipe.height });
    for (let i = 0; i < image.pixels.length; i += 4) {
      const p = image.pixels;
      if (p[i] !== p[i + 1] || p[i] !== p[i + 2] || p[i + 3] !== 255) fail(`${where} must be opaque grayscale (pixel ${i / 4} is not)`);
    }
    out[name] = { kind: "mask", sha256: declared.sha256, bytes: Uint8Array.from(bytes!) };
  }
  return out;
}

/** The SVG a polyline guide is stroked as: white, round caps and joins, on the decal canvas, nothing else. */
export function decalPolylineSvg(width: number, height: number, points: readonly (readonly [number, number])[], strokeWidth: number): Uint8Array {
  const list = points.map(([x, y]) => `${x},${y}`).join(" ");
  return new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + `<polyline points="${list}" fill="none" stroke="#ffffff" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"/></svg>\n`);
}

export type GuidedDecalStep = { stage: string; build: AssetOperationBuildIdentity; output: AssetRef };
export type GuidedDecalBuild = {
  recipe: GuidedDecalRecipe; guide: AssetRef; fill: AssetRef; mask: AssetRef; decal: AssetRef; steps: GuidedDecalStep[];
  observations: { width: number; height: number; zeroMask: number; fullMask: number; partialMask: number };
};

/**
 * Builds a decal from a normalized recipe and its loaded guides into `root`'s object store. Every stage is a registered
 * asset operation (build identity, content-addressed output); the result lists them in order as lineage.
 */
export async function buildGuidedDecal(root: string, recipeValue: unknown, guides: Record<string, LoadedDecalGuide>): Promise<GuidedDecalBuild> {
  const recipe = normalizeGuidedDecalRecipe(recipeValue), lineage: GuidedDecalStep[] = [];
  const declared = recipe.guides[recipe.shape.guide]!, loaded = guides[recipe.shape.guide];
  if (!loaded || loaded.kind !== declared.kind || loaded.sha256 !== declared.sha256) {
    fail(`guide '${recipe.shape.guide}' was not loaded for its declaration: pass loadGuidedDecalGuides(recipe, read)`);
  }
  async function run(s: Stage, label: string, invocation: Invocation): Promise<AssetRef> {
    const build = await s.identity(root, invocation), result = await s.execute(root, invocation);
    const output = createAssetRef(result.outputs.output);
    const image = parseRgba8Image(await resolveAssetObject(root, output));
    if (image.width !== recipe.width || image.height !== recipe.height) {
      fail(`${label} (${s.operation}) produced ${image.width}x${image.height}; every stage keeps the ${recipe.width}x${recipe.height} canvas`);
    }
    lineage.push({ stage: label, build, output });
    return output;
  }
  let fill: AssetRef | undefined;
  for (const [i, step] of recipe.fill.entries()) {
    const table = i === 0 ? GENERATORS : FILL_TRANSFORMS;
    fill = await run(table[step.operation]!, `fill[${i}]`, i === 0 ? { parameters: step.parameters } : { parameters: step.parameters, inputs: { source: fill } });
  }

  let guideRef: AssetRef, mask: AssetRef;
  if (loaded!.kind === "mask") {
    guideRef = (await storeAssetObject(root, { bytes: loaded!.bytes, kind: "image", mediaType: RGBA8_IMAGE_MEDIA_TYPE,
      metadata: { guide: "mask", space: DECAL_GUIDE_SPACE, sampling: "data", channelColorSpace: "linear" } })).asset;
    mask = guideRef;
  } else {
    guideRef = (await storeAssetObject(root, { bytes: decalPolylineSvg(recipe.width, recipe.height, loaded!.points, recipe.shape.strokeWidth!),
      kind: "vector-image", mediaType: "image/svg+xml", metadata: { guide: "polyline", space: DECAL_GUIDE_SPACE, polylineSha256: loaded!.sha256 } })).asset;
    const coverage = await run(stage("image.vector.rasterize", createVectorRasterizeOperationBuildIdentity, executeVectorRasterizeOperation), "shape.stroke",
      { parameters: { width: recipe.width, height: recipe.height, padding: 0 }, inputs: { source: guideRef } });
    mask = await run(stage("image.channel.extract", createImageChannelExtractOperationBuildIdentity, executeImageChannelExtractOperation), "shape.coverage",
      { parameters: { channel: "alpha" }, inputs: { source: coverage } });
  }
  for (const [i, step] of recipe.shape.steps.entries()) {
    mask = await run(MASK_TRANSFORMS[step.operation]!, `shape.steps[${i}]`, { parameters: step.parameters, inputs: { source: mask } });
  }
  const decal = await run(stage("image.mask.apply", createImageMaskApplyOperationBuildIdentity, executeImageMaskApplyOperation), "decal",
    { parameters: { channel: "luma" }, inputs: { source: fill, mask } });

  const pixels = parseRgba8Image(await resolveAssetObject(root, mask)).pixels;
  let zeroMask = 0, fullMask = 0;
  for (let i = 0; i < pixels.length; i += 4) { if (pixels[i] === 0) zeroMask += 1; else if (pixels[i] === 255) fullMask += 1; }
  const total = recipe.width * recipe.height;
  return { recipe, guide: guideRef, fill: fill!, mask, decal, steps: lineage,
    observations: { width: recipe.width, height: recipe.height, zeroMask, fullMask, partialMask: total - zeroMask - fullMask } };
}

/** Stable JSON evidence for a build: recipe id, the guide's declared pin (no path) and every stage's identity and output. */
export function guidedDecalLineage(build: GuidedDecalBuild): Uint8Array {
  const { file: _file, ...pin } = build.recipe.guides[build.recipe.shape.guide]!;
  return new TextEncoder().encode(`${canonicalJson({
    schema: "guided-decal-lineage-v1", recipe: build.recipe.id, guide: { name: build.recipe.shape.guide, ...pin }, observations: build.observations,
    steps: build.steps.map((s) => ({ stage: s.stage, operation: `${s.build.operation.id}@${s.build.operation.version}`, parameters: s.build.parameters, output: s.output.sha256 })),
  } as unknown as Json)}\n`);
}
