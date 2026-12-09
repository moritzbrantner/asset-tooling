// Material Studio layers (#877): a recipe stacks ordered layers over one procedural material preset (#860/#861), each
// through a procedural mask. Contract: docs/procedural-materials.md#layered-recipes.
//
// A layer is either another preset of the same generator (dirt, moss, …) blended through its mask, or an adjustment of
// the stack below (wear: bleach, smooth, flatten). There is no second generator: every surface comes from
// `generateMaterial`, and this module only samples, masks and blends its maps. Blending keeps channel semantics: base
// colour mixes in linear light and is re-encoded as sRGB, roughness and metallic (ORM) mix linearly, height mixes or adds,
// and normals blend as vectors (normalised lerp, or reoriented normal mapping for detail) instead of being re-derived.
//
// The module is pure and exact like the generator (IEEE arithmetic, Math.sqrt/floor/round/imul and table-based sRGB), so
// a recipe gives the same bytes in Bun and in the playground page. Saved mask guides (#140) arrive already verified; the
// headless build loads them (scripts/build-procedural-material.ts, `loadMaterialRecipeGuides`).
import {
  MATERIAL_FAMILY_SPECS, PROCEDURAL_MATERIALS_GENERATOR, cellBits, fbm, generateMaterial, neutralShading, normalizeMaterialPreset, worley,
  type MaterialMaps, type MaterialPreset,
} from "./procedural-materials.ts";
import { deriveKey } from "./hash-kernels.ts";

export const PROCEDURAL_MATERIAL_RECIPE_SCHEMA = "procedural-material-recipe-v1";
/** Bump when the composition of an unchanged recipe (masks or blending) changes its output. 2: hash-kernels v1 mask seeds (#952). */
export const PROCEDURAL_MATERIAL_LAYERS_VERSION = 2;
export const MAX_RECIPE_LAYERS = 8;
export const MAX_MASK_TERMS = 6;
/** The only space a material mask guide may declare: one material tile, columns along u, rows down v, wrapping. */
export const MATERIAL_GUIDE_SPACE = "material-tile";
/** Largest saved guide edge, in pixels. */
export const MAX_GUIDE_SIZE = 2048;
/** A layer preset repeats at most this many times across the base tile. */
export const MAX_LAYER_REPEAT = 32;

export type MaskSource = "constant" | "noise" | "cells" | "height" | "cavity" | "slope" | "guide";
export const MASK_SOURCES: readonly MaskSource[] = ["constant", "noise", "cells", "height", "cavity", "slope", "guide"];
export type MaskOp = "multiply" | "add" | "subtract" | "max" | "min";
export const MASK_OPS: readonly MaskOp[] = ["multiply", "add", "subtract", "max", "min"];

/**
 * One term of a layer's mask. Its raw value (0..1) is remapped by `range` (a smoothstep from `range[0]` to `range[1]`;
 * equal ends make a hard step), optionally inverted, then folded into the mask so far by `op` (the first term's `op` is
 * ignored). `height`, `cavity` and `slope` read the stack as the layers below left it.
 */
export interface MaskTerm {
  source: MaskSource;
  op: MaskOp;
  range: [number, number];
  invert: boolean;
  /** constant: the value. */
  value?: number;
  /** noise, cells: feature size across, in metres (a whole number of features per tile; the nearest to tile / scale). */
  scaleMetres?: number;
  /** noise, cells: features this many times longer along u (the grain of planks) than across. */
  stretch?: number;
  /** noise: octaves. */
  octaves?: number;
  /**
   * cavity: neighbourhood radius in metres; the term is how far the stack lies below its neighbourhood mean (crevices high,
   * convex edges low). height: optional; the stack's height averaged over this radius, so a low gap reaches its neighbours.
   */
  radiusMetres?: number;
  /** guide: a name in the recipe's `guides`. */
  guide?: string;
  /** Added to the term's derived seed, to try another pattern without renaming the layer. */
  seed?: number;
}

export type ColourBlend = "mix" | "multiply";
export type NormalBlend = "mix" | "detail" | "keep";
export type HeightBlend = "mix" | "add" | "keep";

interface LayerBase { id: string; label: string; opacity: number; mask: MaskTerm[] }
/** Another preset blended through the mask. Its tile must fit the base tile a whole number of times. */
export interface MaterialLayer extends LayerBase {
  kind: "material";
  preset: MaterialPreset;
  colour: ColourBlend;
  normal: NormalBlend;
  height: HeightBlend;
}
/** Changes the stack below where the mask is set: wear, bleaching, polish, grime. */
export interface AdjustLayer extends LayerBase {
  kind: "adjust";
  /** Mixes the colour towards `tint` (sRGB) by this much. */
  tint: string;
  tintAmount: number;
  /** Mixes the colour towards its own luminance. */
  desaturate: number;
  /** Scales the linear colour by 1 + lighten (−1 darkens to black). */
  lighten: number;
  /** Added to roughness. */
  roughness: number;
  /** Added to height. */
  height: number;
  /** Lerps the normal towards flat. */
  flatten: number;
}
export type RecipeLayer = MaterialLayer | AdjustLayer;

/**
 * A saved scalar mask guide over one tile (#140's guide convention): an opaque grayscale RGBA8 image (`rgba8+json`,
 * src/image-rgba8.ts) whose identity is its SHA-256 and byte length. Pixel (i, j)'s centre sits at
 * u = (i + ½) / width, v = (j + ½) / height; sampling wraps, so a guide of any size tiles with the material.
 */
export interface MaterialGuide {
  kind: "mask"; space: typeof MATERIAL_GUIDE_SPACE; file: string; sha256: string; bytes: number; width: number; height: number;
  filter: "nearest" | "bilinear";
}
/** A guide's verified values, row-major, 0..255. */
export interface LoadedMaterialGuide { sha256: string; width: number; height: number; values: Uint8Array }

export interface MaterialRecipe {
  schema: typeof PROCEDURAL_MATERIAL_RECIPE_SCHEMA;
  id: string;
  label: string;
  base: MaterialPreset;
  layers: RecipeLayer[];
  guides: Record<string, MaterialGuide>;
}

export class MaterialRecipeError extends Error {
  constructor(message: string, readonly field?: string) { super(message); }
}

// --- validation ------------------------------------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const fail = (message: string, field?: string): never => { throw new MaterialRecipeError(message, field); };
function object(value: unknown, where: string, keys: readonly string[]): Obj {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(`${where} is a JSON object`, where);
  for (const key of Object.keys(value as Obj)) if (!keys.includes(key)) fail(`${where} has no field ${key}`, `${where}.${key}`);
  return value as Obj;
}
function number(value: unknown, where: string, min: number, max: number, fallback?: number): number {
  const v = value ?? fallback;
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) fail(`${where} is a number ${min}–${max}`, where);
  return v as number;
}
function integer(value: unknown, where: string, min: number, max: number, fallback?: number): number {
  const v = number(value, where, min, max, fallback);
  if (!Number.isInteger(v)) fail(`${where} is a whole number ${min}–${max}`, where);
  return v;
}
function oneOf<T extends string>(value: unknown, where: string, options: readonly T[], fallback?: T): T {
  const v = value ?? fallback;
  if (typeof v !== "string" || !(options as readonly string[]).includes(v)) fail(`${where} is one of ${options.join(", ")}`, where);
  return v as T;
}
const TOKEN = /^[a-z0-9][a-z0-9-]{0,31}$/;
const COLOUR = /^#[0-9a-f]{6}$/;

/** The base tile's metres over a layer preset's: a whole number of repeats, or the recipe fails. */
export function layerRepeat(base: MaterialPreset, layer: MaterialPreset): number {
  const ratio = base.metresPerTile / layer.metresPerTile, k = Math.round(ratio);
  return k >= 1 && k <= MAX_LAYER_REPEAT && Math.abs(ratio - k) <= 1e-9 * k ? k : 0;
}
/** Features per tile for a term's scale: a whole number, the nearest to tile / scale, at least one. */
export function featuresPerTile(metresPerTile: number, scaleMetres: number): number {
  return Math.max(1, Math.round(metresPerTile / scaleMetres));
}

const TERM_KEYS: Record<MaskSource, readonly string[]> = {
  constant: ["value"], noise: ["scaleMetres", "stretch", "octaves", "seed"], cells: ["scaleMetres", "stretch", "seed"],
  height: ["radiusMetres"], cavity: ["radiusMetres"], slope: [], guide: ["guide"],
};
function normalizeTerm(raw: unknown, where: string, base: MaterialPreset, guides: Record<string, MaterialGuide>, used: Set<string>): MaskTerm {
  const source = oneOf((raw as Obj | null)?.source, `${where}.source`, MASK_SOURCES);
  const v = object(raw, where, ["source", "op", "range", "invert", ...TERM_KEYS[source]]);
  const range = v.range ?? [0, 1];
  if (!Array.isArray(range) || range.length !== 2) fail(`${where}.range is [from, to]`, `${where}.range`);
  const lo = number((range as unknown[])[0], `${where}.range[0]`, 0, 1), hi = number((range as unknown[])[1], `${where}.range[1]`, 0, 1);
  if (hi < lo) fail(`${where}.range ends at or above where it starts`, `${where}.range`);
  if (v.invert !== undefined && typeof v.invert !== "boolean") fail(`${where}.invert is true or false`, `${where}.invert`);
  const term: MaskTerm = { source, op: oneOf(v.op, `${where}.op`, MASK_OPS, "multiply"), range: [lo, hi], invert: v.invert === true };
  if (source === "constant") term.value = number(v.value, `${where}.value`, 0, 1);
  if (source === "noise" || source === "cells") {
    term.scaleMetres = number(v.scaleMetres, `${where}.scaleMetres`, .005, 64);
    if (term.scaleMetres > base.metresPerTile) fail(`${where}.scaleMetres is at most the tile (${base.metresPerTile} m): a mask repeats with its tile`, `${where}.scaleMetres`);
    term.stretch = integer(v.stretch, `${where}.stretch`, 1, 16, 1);
    if (featuresPerTile(base.metresPerTile, term.scaleMetres) > base.size / 2) fail(`${where}.scaleMetres is finer than two texels at ${base.size}²`, `${where}.scaleMetres`);
    term.seed = integer(v.seed, `${where}.seed`, 0, 0xffff, 0);
  }
  if (source === "noise") term.octaves = integer(v.octaves, `${where}.octaves`, 1, 6, 4);
  if (source === "cavity" || (source === "height" && v.radiusMetres !== undefined)) {
    term.radiusMetres = number(v.radiusMetres, `${where}.radiusMetres`, .001, 64);
    const px = Math.round(term.radiusMetres / base.metresPerTile * base.size);
    if (px < 1 || px > base.size / 4) fail(`${where}.radiusMetres is 1 texel to a quarter tile (${base.metresPerTile / base.size}–${base.metresPerTile / 4} m) at this size`, `${where}.radiusMetres`);
  }
  if (source === "guide") {
    if (typeof v.guide !== "string" || !guides[v.guide]) fail(`${where}.guide names a declared guide`, `${where}.guide`);
    term.guide = v.guide as string;
    used.add(term.guide);
  }
  return term;
}

function normalizeGuide(raw: unknown, where: string): MaterialGuide {
  const v = object(raw, where, ["kind", "space", "file", "sha256", "bytes", "width", "height", "filter"]);
  if (v.kind !== "mask") fail(`${where}.kind is mask`, `${where}.kind`);
  if (v.space !== MATERIAL_GUIDE_SPACE) fail(`${where}.space is ${MATERIAL_GUIDE_SPACE} (one tile, u along columns, v down rows): a guide is never stretched from another space`, `${where}.space`);
  if (typeof v.file !== "string" || !/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/.test(v.file) || v.file.split("/").some((p) => p === ".." || p === ".")) {
    fail(`${where}.file is a portable relative path inside the recipe's folder`, `${where}.file`);
  }
  if (typeof v.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(v.sha256)) fail(`${where}.sha256 is a lowercase SHA-256`, `${where}.sha256`);
  return {
    kind: "mask", space: MATERIAL_GUIDE_SPACE, file: v.file as string, sha256: v.sha256 as string, bytes: integer(v.bytes, `${where}.bytes`, 1, 64 * 1024 * 1024),
    width: integer(v.width, `${where}.width`, 1, MAX_GUIDE_SIZE), height: integer(v.height, `${where}.height`, 1, MAX_GUIDE_SIZE),
    filter: oneOf(v.filter, `${where}.filter`, ["nearest", "bilinear"] as const, "bilinear"),
  };
}

function normalizeLayer(raw: unknown, where: string, base: MaterialPreset, guides: Record<string, MaterialGuide>, used: Set<string>): RecipeLayer {
  const kind = oneOf((raw as Obj | null)?.kind, `${where}.kind`, ["material", "adjust"] as const);
  const common = ["id", "label", "kind", "opacity", "mask"];
  const v = object(raw, where, kind === "material" ? [...common, "preset", "colour", "normal", "height"]
    : [...common, "tint", "tintAmount", "desaturate", "lighten", "roughness", "height", "flatten"]);
  if (typeof v.id !== "string" || !TOKEN.test(v.id)) fail(`${where}.id is a lowercase token of letters, digits and dashes (at most 32)`, `${where}.id`);
  const id = v.id as string;
  const label = v.label ?? id;
  if (typeof label !== "string" || label.length > 120) fail(`${where}.label is a string of at most 120 characters`, `${where}.label`);
  if (!Array.isArray(v.mask) || v.mask.length < 1 || v.mask.length > MAX_MASK_TERMS) fail(`${where}.mask is a list of 1–${MAX_MASK_TERMS} terms`, `${where}.mask`);
  const mask = (v.mask as unknown[]).map((t, i) => normalizeTerm(t, `${where}.mask[${i}]`, base, guides, used));
  const opacity = number(v.opacity, `${where}.opacity`, 0, 1, 1);
  if (kind === "material") {
    let preset: MaterialPreset;
    try { preset = normalizeMaterialPreset(v.preset); } catch (error) { return fail(`${where}.preset: ${error instanceof Error ? error.message : String(error)}`, `${where}.preset`); }
    if (!layerRepeat(base, preset)) {
      fail(`${where}: its preset's tile (${preset.metresPerTile} m) must fit the base tile (${base.metresPerTile} m) a whole number of times (1–${MAX_LAYER_REPEAT}), so it keeps its physical scale and tiles`, `${where}.preset`);
    }
    return {
      id, label: label as string, kind, opacity, mask, preset, colour: oneOf(v.colour, `${where}.colour`, ["mix", "multiply"] as const, "mix"),
      normal: oneOf(v.normal, `${where}.normal`, ["mix", "detail", "keep"] as const, "mix"), height: oneOf(v.height, `${where}.height`, ["mix", "add", "keep"] as const, "mix"),
    };
  }
  const tint = v.tint ?? "#808080";
  if (typeof tint !== "string" || !COLOUR.test(tint)) fail(`${where}.tint is a lowercase #rrggbb colour`, `${where}.tint`);
  return {
    id, label: label as string, kind, opacity, mask, tint: tint as string, tintAmount: number(v.tintAmount, `${where}.tintAmount`, 0, 1, 0),
    desaturate: number(v.desaturate, `${where}.desaturate`, 0, 1, 0), lighten: number(v.lighten, `${where}.lighten`, -1, 1, 0),
    roughness: number(v.roughness, `${where}.roughness`, -1, 1, 0), height: number(v.height, `${where}.height`, -1, 1, 0), flatten: number(v.flatten, `${where}.flatten`, 0, 1, 0),
  };
}

/**
 * Validates a recipe and fills defaults. Unknown fields, out-of-range values, layer tiles that do not divide the base
 * tile, undeclared or unused guides and duplicate layer ids fail; nothing is clamped.
 */
export function normalizeMaterialRecipe(raw: unknown): MaterialRecipe {
  const v = object(raw, "recipe", ["schema", "id", "label", "base", "layers", "guides"]);
  if (v.schema !== PROCEDURAL_MATERIAL_RECIPE_SCHEMA) fail(`schema must be ${PROCEDURAL_MATERIAL_RECIPE_SCHEMA}`, "schema");
  if (typeof v.id !== "string" || !/^[a-z0-9][a-z0-9.-]{0,63}$/.test(v.id)) fail("id is a lowercase token of letters, digits, dots and dashes", "id");
  const label = v.label ?? v.id;
  if (typeof label !== "string" || label.length > 120) fail("label is a string of at most 120 characters", "label");
  let base: MaterialPreset;
  try { base = normalizeMaterialPreset(v.base); } catch (error) { return fail(`base: ${error instanceof Error ? error.message : String(error)}`, "base"); }
  const rawGuides = object(v.guides ?? {}, "guides", Object.keys((v.guides ?? {}) as Obj));
  const guides: Record<string, MaterialGuide> = {};
  for (const [name, g] of Object.entries(rawGuides)) {
    if (!TOKEN.test(name)) fail(`guide name ${name} is a lowercase token`, `guides.${name}`);
    guides[name] = normalizeGuide(g, `guides.${name}`);
  }
  if (!Array.isArray(v.layers) || v.layers.length > MAX_RECIPE_LAYERS) fail(`layers is a list of at most ${MAX_RECIPE_LAYERS}`, "layers");
  const used = new Set<string>();
  const layers = (v.layers as unknown[]).map((l, i) => normalizeLayer(l, `layers[${i}]`, base, guides, used));
  const ids = new Set<string>();
  for (const layer of layers) { if (ids.has(layer.id)) fail(`layer id ${layer.id} is used twice`, "layers"); ids.add(layer.id); }
  for (const name of Object.keys(guides)) if (!used.has(name)) fail(`guide ${name} is declared but no mask uses it`, `guides.${name}`);
  return { schema: PROCEDURAL_MATERIAL_RECIPE_SCHEMA, id: v.id as string, label: label as string, base, layers, guides };
}

// --- composition -----------------------------------------------------------------------------------------------------

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smoothstep = (a: number, b: number, x: number) => {
  if (b <= a) return x < a ? 0 : 1;
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const byte = (x: number) => Math.round(clamp01(x) * 255);
const round9 = (x: number) => Math.round(x * 1e9) / 1e9;
const srgbToLinear = (c: number) => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
let linearTable: Float64Array | undefined, midTable: Float64Array | undefined;
/** sRGB byte → linear, rounded to 1e-9 as the generator's neutral shading does, so engines agree. */
function linearOf(b: number) {
  if (!linearTable) { linearTable = new Float64Array(256); for (let i = 0; i < 256; i += 1) linearTable[i] = round9(srgbToLinear(i / 255)); }
  return linearTable[b]!;
}
/** Linear → nearest sRGB byte, by the midpoints between adjacent bytes. */
function srgbByte(linear: number) {
  if (!midTable) { midTable = new Float64Array(255); for (let i = 0; i < 255; i += 1) midTable[i] = round9(srgbToLinear((i + .5) / 255)); }
  let lo = 0, hi = 255;
  while (lo < hi) { const m = (lo + hi) >> 1; if (linear < midTable[m]!) hi = m; else lo = m + 1; }
  return lo;
}

/** The stack while composing: linear colour, height, roughness, metallic and a tangent-space normal, per texel. */
interface Stack { size: number; r: Float64Array; g: Float64Array; b: Float64Array; h: Float64Array; rough: Float64Array; metal: Float64Array; nx: Float64Array; ny: Float64Array; nz: Float64Array }
function decode(maps: MaterialMaps): Stack {
  const size = maps.size, count = size * size, s: Stack = {
    size, r: new Float64Array(count), g: new Float64Array(count), b: new Float64Array(count), h: new Float64Array(count), rough: new Float64Array(count),
    metal: new Float64Array(count), nx: new Float64Array(count), ny: new Float64Array(count), nz: new Float64Array(count),
  };
  for (let i = 0; i < count; i += 1) {
    const o = i * 4;
    s.r[i] = linearOf(maps.baseColor[o]!); s.g[i] = linearOf(maps.baseColor[o + 1]!); s.b[i] = linearOf(maps.baseColor[o + 2]!);
    s.h[i] = maps.height[o]! / 255; s.rough[i] = maps.orm[o + 1]! / 255; s.metal[i] = maps.orm[o + 2]! / 255;
    // Decoded as stored (within a byte of unit length): a texel no layer touches re-encodes to its own bytes. Blends normalise.
    s.nx[i] = maps.normal[o]! / 127.5 - 1; s.ny[i] = maps.normal[o + 1]! / 127.5 - 1; s.nz[i] = maps.normal[o + 2]! / 127.5 - 1;
  }
  return s;
}

/**
 * A layer's stream: the low word of `deriveKey(recipe seed, "asset-tooling/procedural-materials/layers", layer id)`
 * (#952), so a layer's masks keep their pattern when layers are added or reordered.
 */
const layerStream = (seed: number, id: string) => Number(deriveKey(BigInt(seed >>> 0), `${PROCEDURAL_MATERIALS_GENERATOR}/layers`, id) & 0xffffffffn);

/** A tent-weighted mean over `radius` texels: two wrapped box means of half the radius, so blurred masks have no square ends. */
function smoothMean(field: Float64Array, size: number, radius: number): Float64Array {
  const half = Math.max(1, Math.round(radius / 2));
  return boxMean(boxMean(field, size, half), size, half);
}
/** Mean of a wrapped square neighbourhood of `radius` texels, by a summed-area table over the wrapped field. */
function boxMean(field: Float64Array, size: number, radius: number): Float64Array {
  const span = 2 * radius + 1, rows = new Float64Array(size * size), out = new Float64Array(size * size);
  for (let y = 0; y < size; y += 1) {
    let sum = 0;
    for (let d = -radius; d <= radius; d += 1) sum += field[y * size + ((d % size) + size) % size]!;
    for (let x = 0; x < size; x += 1) {
      rows[y * size + x] = sum;
      sum += field[y * size + (x + radius + 1) % size]! - field[y * size + ((x - radius) % size + size) % size]!;
    }
  }
  for (let x = 0; x < size; x += 1) {
    let sum = 0;
    for (let d = -radius; d <= radius; d += 1) sum += rows[(((d % size) + size) % size) * size + x]!;
    for (let y = 0; y < size; y += 1) {
      out[y * size + x] = sum / (span * span);
      sum += rows[((y + radius + 1) % size) * size + x]! - rows[(((y - radius) % size + size) % size) * size + x]!;
    }
  }
  return out;
}

function sampleGuide(guide: MaterialGuide, data: LoadedMaterialGuide, u: number, v: number) {
  const w = data.width, h = data.height, at = (i: number, j: number) => data.values[(((j % h) + h) % h) * w + (((i % w) + w) % w)]! / 255;
  const x = (u - Math.floor(u)) * w - .5, y = (v - Math.floor(v)) * h - .5;
  if (guide.filter === "nearest") return at(Math.floor(x + .5), Math.floor(y + .5));
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
  const top = at(i, j) + (at(i + 1, j) - at(i, j)) * fx, bottom = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * fx;
  return top + (bottom - top) * fy;
}

/** A layer's mask (0..1, before opacity) over the stack as the layers below left it. */
function layerMask(layer: RecipeLayer, recipe: MaterialRecipe, stack: Stack, guides: Record<string, LoadedMaterialGuide>, ox: number, oy: number): Float64Array {
  const size = stack.size, count = size * size, mpt = recipe.base.metresPerTile, out = new Float64Array(count);
  const stream = layerStream(recipe.base.seed, layer.id);
  layer.mask.forEach((term, t) => {
    // The term's own stream: the top 30 bits of pcg3d(term index, term seed, layer stream).
    const seed = cellBits(t + 1, term.seed ?? 0, stream) >>> 2;
    let raw: (i: number, u: number, v: number) => number;
    if (term.source === "constant") { const value = term.value!; raw = () => value; }
    else if (term.source === "noise" || term.source === "cells") {
      // Features across v; `stretch` times longer along u. Whole numbers per tile, so the mask tiles.
      const fy = featuresPerTile(mpt, term.scaleMetres!), fx = Math.max(1, Math.round(fy / term.stretch!));
      if (term.source === "noise") { const oct = term.octaves!; raw = (_, u, v) => clamp01(.5 + .5 * fbm(u, v, fx, fy, oct, seed)); }
      else raw = (_, u, v) => (worley(u, v, fx, fy, .9, seed).id >>> 16) / 65535;
    } else if (term.source === "height") {
      const field = term.radiusMetres === undefined ? stack.h : smoothMean(stack.h, size, Math.round(term.radiusMetres / mpt * size));
      raw = (i) => field[i]!;
    }
    else if (term.source === "slope") raw = (i) => clamp01(1 - stack.nz[i]!);
    else if (term.source === "cavity") {
      const mean = smoothMean(stack.h, size, Math.round(term.radiusMetres! / mpt * size));
      raw = (i) => clamp01(.5 + 2 * (mean[i]! - stack.h[i]!));
    } else {
      const declared = recipe.guides[term.guide!]!, data = guides[term.guide!];
      if (!data || data.sha256 !== declared.sha256 || data.width !== declared.width || data.height !== declared.height || data.values.length !== declared.width * declared.height) {
        throw new MaterialRecipeError(`guide ${term.guide} is not loaded or does not match its declaration`, `guides.${term.guide}`);
      }
      raw = (_, u, v) => sampleGuide(declared, data, u, v);
    }
    const [lo, hi] = term.range;
    for (let y = 0; y < size; y += 1) {
      const v = (y + oy + .5) / size;
      for (let x = 0; x < size; x += 1) {
        const i = y * size + x, u = (x + ox + .5) / size;
        let m = smoothstep(lo, hi, raw(i, u, v));
        if (term.invert) m = 1 - m;
        if (t === 0) { out[i] = m; continue; }
        const a = out[i]!;
        out[i] = clamp01(term.op === "multiply" ? a * m : term.op === "add" ? a + m : term.op === "subtract" ? a - m : term.op === "max" ? Math.max(a, m) : Math.min(a, m));
      }
    }
  });
  return out;
}

/** Reoriented normal mapping (Barré-Brisebois and Hill): detail `d` laid onto base `b`, both unit tangent-space normals. */
function reorient(bx: number, by: number, bz: number, dx: number, dy: number, dz: number, out: Float64Array) {
  const bl = Math.sqrt(bx * bx + by * by + bz * bz) || 1;
  const tx = bx / bl, ty = by / bl, tz = bz / bl + 1, ux = -dx, uy = -dy, uz = dz;
  const k = (tx * ux + ty * uy + tz * uz) / tz;
  const rx = tx * k - ux, ry = ty * k - uy, rz = tz * k - uz, len = Math.sqrt(rx * rx + ry * ry + rz * rz) || 1;
  out[0] = rx / len; out[1] = ry / len; out[2] = rz / len;
}

function blendMaterial(layer: MaterialLayer, recipe: MaterialRecipe, stack: Stack, mask: Float64Array, ox: number, oy: number) {
  const k = layerRepeat(recipe.base, layer.preset), maps = generateMaterial(layer.preset), src = decode(maps), S = src.size, size = stack.size;
  const tmp = new Float64Array(3);
  for (let y = 0; y < size; y += 1) {
    // The layer's texel coordinates at this base texel's centre, wrapped: exact when S·k equals the base size.
    const ly = ((y + oy + .5) * k * S) / size - .5, j0 = Math.floor(ly), fy = ly - j0, ra = ((j0 % S) + S) % S, rb = (ra + 1) % S;
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x, m = mask[i]!;
      if (m <= 0) continue;
      const lx = ((x + ox + .5) * k * S) / size - .5, i0 = Math.floor(lx), fx = lx - i0, ca = ((i0 % S) + S) % S, cb = (ca + 1) % S;
      const a = ra * S + ca, b = ra * S + cb, c = rb * S + ca, d = rb * S + cb;
      const w = (f: Float64Array) => { const top = f[a]! + (f[b]! - f[a]!) * fx, bottom = f[c]! + (f[d]! - f[c]!) * fx; return top + (bottom - top) * fy; };
      const lr = w(src.r), lg = w(src.g), lb = w(src.b);
      const r = stack.r[i]!, g = stack.g[i]!, bl = stack.b[i]!;
      if (layer.colour === "mix") { stack.r[i] = r + (lr - r) * m; stack.g[i] = g + (lg - g) * m; stack.b[i] = bl + (lb - bl) * m; }
      else { stack.r[i] = r * (1 + (lr - 1) * m); stack.g[i] = g * (1 + (lg - 1) * m); stack.b[i] = bl * (1 + (lb - 1) * m); }
      stack.rough[i] = stack.rough[i]! + (w(src.rough) - stack.rough[i]!) * m;
      stack.metal[i] = stack.metal[i]! + (w(src.metal) - stack.metal[i]!) * m;
      if (layer.height === "mix") stack.h[i] = stack.h[i]! + (w(src.h) - stack.h[i]!) * m;
      else if (layer.height === "add") stack.h[i] = clamp01(stack.h[i]! + (w(src.h) - .5) * m);
      if (layer.normal === "keep") continue;
      let nx = w(src.nx), ny = w(src.ny), nz = w(src.nz);
      if (layer.normal === "mix") { nx = stack.nx[i]! + (nx - stack.nx[i]!) * m; ny = stack.ny[i]! + (ny - stack.ny[i]!) * m; nz = stack.nz[i]! + (nz - stack.nz[i]!) * m; }
      else {
        // Detail: the layer's relief, faded towards flat by the mask, laid onto the stack's normal.
        nx *= m; ny *= m; nz = 1 + (nz - 1) * m;
        const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        reorient(stack.nx[i]!, stack.ny[i]!, stack.nz[i]!, nx / len, ny / len, nz / len, tmp);
        stack.nx[i] = tmp[0]!; stack.ny[i] = tmp[1]!; stack.nz[i] = tmp[2]!; continue;
      }
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      stack.nx[i] = nx / len; stack.ny[i] = ny / len; stack.nz[i] = nz / len;
    }
  }
}

function adjust(layer: AdjustLayer, stack: Stack, mask: Float64Array) {
  const tint = [1, 3, 5].map((o) => linearOf(parseInt(layer.tint.slice(o, o + 2), 16)));
  for (let i = 0; i < mask.length; i += 1) {
    const m = mask[i]!;
    if (m <= 0) continue;
    let r = stack.r[i]!, g = stack.g[i]!, b = stack.b[i]!;
    const t = layer.tintAmount * m;
    r += (tint[0]! - r) * t; g += (tint[1]! - g) * t; b += (tint[2]! - b) * t;
    const lum = .2126 * r + .7152 * g + .0722 * b, d = layer.desaturate * m;
    r += (lum - r) * d; g += (lum - g) * d; b += (lum - b) * d;
    const l = 1 + layer.lighten * m;
    stack.r[i] = clamp01(r * l); stack.g[i] = clamp01(g * l); stack.b[i] = clamp01(b * l);
    stack.rough[i] = clamp01(stack.rough[i]! + layer.roughness * m);
    stack.h[i] = clamp01(stack.h[i]! + layer.height * m);
    if (layer.flatten > 0) {
      const f = layer.flatten * m, nx = stack.nx[i]! * (1 - f), ny = stack.ny[i]! * (1 - f), nz = stack.nz[i]! + (1 - stack.nz[i]!) * f;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      stack.nx[i] = nx / len; stack.ny[i] = ny / len; stack.nz[i] = nz / len;
    }
  }
}

/** A composed recipe: the material maps (as `generateMaterial` gives them) and each layer's final mask, inspectable. */
export interface ComposedMaterial extends MaterialMaps {
  /** Each layer's mask times its opacity, as an opaque grey RGBA8 image (linear data), by layer id in order. */
  masks: Record<string, Uint8Array>;
}

/**
 * Composes a normalized recipe: generates its base, then applies each layer in order. `guides` holds the verified data of
 * every declared guide. `offset` shifts sampling by whole texels (seam checks only), as `generateMaterial`'s does.
 */
export function composeMaterial(recipe: MaterialRecipe, { guides = {}, offset = [0, 0] }: { guides?: Record<string, LoadedMaterialGuide>; offset?: readonly [number, number] } = {}): ComposedMaterial {
  const baseMaps = generateMaterial(recipe.base, { offset });
  const stack = decode(baseMaps), size = stack.size, count = size * size, [ox, oy] = offset;
  const masks: Record<string, Uint8Array> = {};
  for (const layer of recipe.layers) {
    const mask = layerMask(layer, recipe, stack, guides, ox, oy);
    for (let i = 0; i < count; i += 1) mask[i] = mask[i]! * layer.opacity;
    const image = new Uint8Array(count * 4);
    for (let i = 0; i < count; i += 1) { const g = byte(mask[i]!); image[i * 4] = image[i * 4 + 1] = image[i * 4 + 2] = g; image[i * 4 + 3] = 255; }
    masks[layer.id] = image;
    if (layer.kind === "material") blendMaterial(layer, recipe, stack, mask, ox, oy); else adjust(layer, stack, mask);
  }
  if (!recipe.layers.length) return { ...baseMaps, masks };
  const baseColor = new Uint8Array(count * 4), normal = new Uint8Array(count * 4), roughness = new Uint8Array(count * 4);
  const metallic = new Uint8Array(count * 4), height = new Uint8Array(count * 4), orm = new Uint8Array(count * 4);
  for (let i = 0; i < count; i += 1) {
    const o = i * 4;
    baseColor[o] = srgbByte(stack.r[i]!); baseColor[o + 1] = srgbByte(stack.g[i]!); baseColor[o + 2] = srgbByte(stack.b[i]!); baseColor[o + 3] = 255;
    normal[o] = byte(.5 + .5 * stack.nx[i]!); normal[o + 1] = byte(.5 + .5 * stack.ny[i]!); normal[o + 2] = byte(.5 + .5 * stack.nz[i]!); normal[o + 3] = 255;
    const rb = byte(stack.rough[i]!), mb = byte(stack.metal[i]!), hb = byte(stack.h[i]!);
    roughness[o] = roughness[o + 1] = roughness[o + 2] = rb; roughness[o + 3] = 255;
    metallic[o] = metallic[o + 1] = metallic[o + 2] = mb; metallic[o + 3] = 255;
    height[o] = height[o + 1] = height[o + 2] = hb; height[o + 3] = 255;
    orm[o] = 255; orm[o + 1] = rb; orm[o + 2] = mb; orm[o + 3] = 255;
  }
  const out: ComposedMaterial = { size, baseColor, normal, roughness, metallic, height, orm, masks };
  // The roof wear mask describes the base's unit layout, which layers do not move: it passes through.
  if (baseMaps.wearMask) out.wearMask = baseMaps.wearMask;
  if (MATERIAL_FAMILY_SPECS[recipe.base.family].garmentFamily) Object.assign(out, neutralShading(baseColor, count));
  return out;
}

/** How each layer's masks resolve at the recipe's scale: repeats of a layer preset and features per tile of each term. */
export function recipeScales(recipe: MaterialRecipe) {
  const mpt = recipe.base.metresPerTile;
  return recipe.layers.map((layer) => ({
    id: layer.id,
    ...(layer.kind === "material" ? { repeat: layerRepeat(recipe.base, layer.preset), texelsPerMetre: layer.preset.size * layerRepeat(recipe.base, layer.preset) / mpt } : {}),
    terms: layer.mask.map((t) => (t.scaleMetres !== undefined
      ? { source: t.source, featuresPerTile: featuresPerTile(mpt, t.scaleMetres), effectiveScaleMetres: mpt / featuresPerTile(mpt, t.scaleMetres) }
      : { source: t.source })),
  }));
}

/** A recipe with no layers over a preset: the starting point when the playground adds a layer to a plain preset. */
export function recipeOfPreset(preset: MaterialPreset): MaterialRecipe {
  return { schema: PROCEDURAL_MATERIAL_RECIPE_SCHEMA, id: preset.id, label: preset.label, base: preset, layers: [], guides: {} };
}
