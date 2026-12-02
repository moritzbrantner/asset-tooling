/**
 * Grass, dirt and rock transitions over terrain patches (#881), using Material Studio presets as the materials.
 *
 * A transition recipe reads only what a terrain patch already produces: its Q8 slope and its named paint masks, which
 * a schema-3 recipe can draw from saved road and settlement guides (#140). Each sample's weights are a pure function
 * of those values and of the sample's world position, so adjacent patches share their edges exactly and patches can
 * be weighted in any order. The materials themselves are `procedural-material-preset-v1` presets pinned by id and the
 * SHA-256 of the effective preset, the same pin a derived preset uses for its parent (#887). Height generation,
 * erosion and ecology belong to moritzbrantner/worldgen; this module only weights surface materials. Docs:
 * docs/terrain-patches.md#material-transitions.
 */
import { crc32, deflateSync, inflateSync } from "node:zlib";
import { canonicalJson } from "./canonical.js";
import { sha256Bytes } from "./hash.js";
import { resolveMaterialPreset, type PresetLibrary, type PresetPin } from "./procedural-material-presets.js";
import type { MaterialFamily, MaterialPreset } from "./procedural-materials.js";
import { terrainHash, terrainSampleWorld, type TerrainPatchRecipe, type Vec2 } from "./terrain-patch-recipes.js";

export const TERRAIN_MATERIAL_TRANSITIONS_SCHEMA = "terrain-material-transitions-v1";
/** The material slots, in the order of the weight image's R, G and B channels. */
export const TERRAIN_MATERIAL_SLOTS = ["grass", "dirt", "rock"] as const;
export type TerrainMaterialSlot = (typeof TERRAIN_MATERIAL_SLOTS)[number];
/** The preset families each slot accepts. */
export const TERRAIN_MATERIAL_FAMILIES: Readonly<Record<TerrainMaterialSlot, readonly MaterialFamily[]>> = {
  grass: ["ground"], dirt: ["ground"], rock: ["stone", "ground"],
};

export type TerrainMaterialRecipe = {
  schema: typeof TERRAIN_MATERIAL_TRANSITIONS_SCHEMA;
  id: string;
  /** Material Studio presets by id, pinned by the SHA-256 of the effective preset. */
  materials: Record<TerrainMaterialSlot, PresetPin>;
  /** Rock fades in from the first to the second slope, in degrees. */
  rock: { slopeDegrees: Vec2 };
  /** Dirt fades in over its slope band, and is full wherever one of its paint masks is (authored roads, settlements). */
  dirt: { slopeDegrees: Vec2; paint: string[] };
  /** World-position noise that moves the slope thresholds by up to `slopeDegrees`, with features of `featureSize` metres. */
  breakup: { seed: number; featureSize: number; slopeDegrees: number };
};

const TOKEN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const PRESET_ID = /^[a-z0-9][a-z0-9.-]*$/;
const SHA256 = /^[0-9a-f]{64}$/;

function record(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${label} must be an object`);
  const object = value as Record<string, unknown>;
  for (const key of Object.keys(object)) if (!keys.includes(key)) throw new Error(`${label} has unknown field ${key}`);
  for (const key of keys) if (object[key] === undefined) throw new Error(`${label}.${key} is required`);
  return object;
}
function num(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw new Error(`${label} must be a number in ${min}..${max}`);
  return value;
}
function range(value: unknown, label: string, min: number, max: number): Vec2 {
  if (!Array.isArray(value) || value.length !== 2) throw new Error(`${label} must be [low, high]`);
  const out: Vec2 = [num(value[0], `${label}[0]`, min, max), num(value[1], `${label}[1]`, min, max)];
  if (!(out[0] < out[1])) throw new Error(`${label}[0] must be below ${label}[1]`);
  return out;
}

/**
 * Validates a transition recipe. With `terrain`, its dirt paint masks must be paint layers of that terrain recipe, so
 * a renamed road or settlement mask fails instead of silently losing its dirt.
 */
export function normalizeTerrainMaterialRecipe(value: unknown, terrain?: Pick<TerrainPatchRecipe, "paint">): TerrainMaterialRecipe {
  const r = record(value, ["schema", "id", "materials", "rock", "dirt", "breakup"], "terrain material recipe");
  if (r.schema !== TERRAIN_MATERIAL_TRANSITIONS_SCHEMA) throw new Error(`schema must be ${TERRAIN_MATERIAL_TRANSITIONS_SCHEMA}`);
  if (typeof r.id !== "string" || !TOKEN.test(r.id)) throw new Error("id must be a lowercase token");
  const m = record(r.materials, TERRAIN_MATERIAL_SLOTS, "materials");
  const materials = Object.fromEntries(TERRAIN_MATERIAL_SLOTS.map((slot) => {
    const pin = record(m[slot], ["id", "sha256"], `materials.${slot}`);
    if (typeof pin.id !== "string" || !PRESET_ID.test(pin.id)) throw new Error(`materials.${slot}.id must be a Material Studio preset id`);
    if (typeof pin.sha256 !== "string" || !SHA256.test(pin.sha256)) throw new Error(`materials.${slot}.sha256 must be the effective preset's lowercase SHA-256`);
    return [slot, { id: pin.id, sha256: pin.sha256 }];
  })) as Record<TerrainMaterialSlot, PresetPin>;
  const rock = record(r.rock, ["slopeDegrees"], "rock");
  const dirt = record(r.dirt, ["slopeDegrees", "paint"], "dirt");
  if (!Array.isArray(dirt.paint) || dirt.paint.length > 8) throw new Error("dirt.paint must be a list of at most 8 paint mask names");
  const paint = dirt.paint.map((name, i) => {
    if (typeof name !== "string" || !TOKEN.test(name)) throw new Error(`dirt.paint[${i}] must be a paint mask name`);
    if (terrain && !Object.hasOwn(terrain.paint, name)) throw new Error(`dirt.paint[${i}] '${name}' is not a paint mask of the terrain recipe`);
    return name;
  });
  if (new Set(paint).size !== paint.length) throw new Error("dirt.paint lists a mask twice");
  const breakup = record(r.breakup, ["seed", "featureSize", "slopeDegrees"], "breakup");
  if (!Number.isInteger(breakup.seed) || (breakup.seed as number) < 0 || (breakup.seed as number) > 0xffffffff) throw new Error("breakup.seed must be a uint32");
  return {
    schema: TERRAIN_MATERIAL_TRANSITIONS_SCHEMA, id: r.id, materials,
    rock: { slopeDegrees: range(rock.slopeDegrees, "rock.slopeDegrees", 0, 90) },
    dirt: { slopeDegrees: range(dirt.slopeDegrees, "dirt.slopeDegrees", 0, 90), paint },
    breakup: { seed: breakup.seed as number, featureSize: num(breakup.featureSize, "breakup.featureSize", 0.5, 1024), slopeDegrees: num(breakup.slopeDegrees, "breakup.slopeDegrees", 0, 30) },
  };
}

/**
 * The effective presets of a recipe's slots from a Material Studio preset library (raw documents by id, as
 * `presetLibrary` builds it). A missing preset, a stale pin or a family the slot does not accept fails closed.
 */
export function resolveTerrainMaterials(recipe: TerrainMaterialRecipe, library: PresetLibrary): Record<TerrainMaterialSlot, MaterialPreset> {
  return Object.fromEntries(TERRAIN_MATERIAL_SLOTS.map((slot) => {
    const pin = recipe.materials[slot], raw = library.get(pin.id);
    if (raw === undefined) throw new Error(`materials.${slot}: preset '${pin.id}' is not in the Material Studio library`);
    const resolved = resolveMaterialPreset(raw, library);
    if (resolved.sha256 !== pin.sha256) throw new Error(`materials.${slot}: preset '${pin.id}' is ${resolved.sha256}, not the pinned ${pin.sha256}`);
    if (!TERRAIN_MATERIAL_FAMILIES[slot].includes(resolved.preset.family)) {
      throw new Error(`materials.${slot}: preset '${pin.id}' is ${resolved.preset.family}, not ${TERRAIN_MATERIAL_FAMILIES[slot].join(" or ")}`);
    }
    return [slot, resolved.preset];
  })) as Record<TerrainMaterialSlot, MaterialPreset>;
}

// ---------- weights ----------
const unit = (h: number) => h / 4294967296;
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const smoothstep = (t: number) => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };
/** Two-octave value noise in −1..1 at world X/Z; the same expression in every patch. */
function breakupNoise(seed: number, x: number, z: number): number {
  let sum = 0;
  for (const [octave, frequency, amplitude] of [[0, 1, 2 / 3], [1, 2, 1 / 3]] as const) {
    const u = x * frequency, v = z * frequency, iu = Math.floor(u), iv = Math.floor(v), fu = fade(u - iu), fv = fade(v - iv);
    const at = (a: number, b: number) => unit(terrainHash(seed, 0x6d617472, octave, a, b)) * 2 - 1;
    const top = at(iu, iv) + (at(iu + 1, iv) - at(iu, iv)) * fu, bottom = at(iu, iv + 1) + (at(iu + 1, iv + 1) - at(iu, iv + 1)) * fu;
    sum += amplitude * (top + (bottom - top) * fv);
  }
  return sum;
}

/** What a patch provides to the weighting: its grid position and the Q8 masks it already wrote. */
export type TerrainMaterialInput = { firstSample: Vec2; width: number; depth: number; slope: Uint8Array; paint: Record<string, Uint8Array> };

/**
 * Per-sample Q8 weights as RGBA8 (R grass, G dirt, B rock, A 255). The three weights of a sample always sum to 255.
 *
 * Slope is the patch's own Q8 slope plus the breakup noise. Rock fades in over `rock.slopeDegrees`, dirt over
 * `dirt.slopeDegrees`, and grass takes the rest. A dirt paint mask is an authored constraint: where it is full, the
 * sample is all dirt and no rock, whatever the slope, so a road or settlement keeps its surface on any ground.
 */
export function terrainMaterialWeights(terrain: Pick<TerrainPatchRecipe, "origin" | "sampleSpacing">, recipe: TerrainMaterialRecipe, patch: TerrainMaterialInput): Uint8Array {
  const { width: w, depth: d, firstSample: [gx0, gz0] } = patch;
  const masks = recipe.dirt.paint.map((name) => {
    const mask = patch.paint[name];
    if (!mask) throw new Error(`dirt paint mask '${name}' is missing from the patch`);
    return mask;
  });
  if (patch.slope.length !== w * d || masks.some((mask) => mask.length !== w * d)) throw new Error("patch masks do not match the patch size");
  const [r0, r1] = recipe.rock.slopeDegrees, [d0, d1] = recipe.dirt.slopeDegrees, { seed, featureSize, slopeDegrees: jitter } = recipe.breakup;
  const out = new Uint8Array(w * d * 4);
  for (let j = 0; j < d; j += 1) for (let i = 0; i < w; i += 1) {
    const k = j * w + i, [x, z] = terrainSampleWorld(terrain as TerrainPatchRecipe, gx0 + i, gz0 + j);
    const slope = patch.slope[k]! * 90 / 255 + (jitter === 0 ? 0 : jitter * breakupNoise(seed, x / featureSize, z / featureSize));
    let authored = 0;
    for (const mask of masks) authored = Math.max(authored, mask[k]!);
    const constraint = authored / 255;
    const rock = smoothstep((slope - r0) / (r1 - r0)) * (1 - constraint);
    const dirt = Math.max(constraint, smoothstep((slope - d0) / (d1 - d0))) * (1 - rock);
    const rock8 = Math.round(rock * 255), dirt8 = Math.min(255 - rock8, Math.round(dirt * 255));
    out.set([255 - rock8 - dirt8, dirt8, rock8, 255], k * 4);
  }
  return out;
}

/** Share of each slot over a set of weight images, 0..1, for legends and reports. */
export function terrainMaterialCoverage(weights: readonly Uint8Array[]): Record<TerrainMaterialSlot, number> {
  let grass = 0, dirt = 0, rock = 0, samples = 0;
  for (const image of weights) {
    for (let k = 0; k < image.length; k += 4) { grass += image[k]!; dirt += image[k + 1]!; rock += image[k + 2]!; }
    samples += image.length / 4;
  }
  const share = (sum: number) => (samples ? sum / (255 * samples) : 0);
  return { grass: share(grass), dirt: share(dirt), rock: share(rock) };
}

const COMPONENT_SEMANTICS = "terrain-material-transitions@1";
/**
 * Key of a patch's `materials` component: the transition recipe and the keys of the terrain components it reads (the
 * height component, whose slope it uses, and its dirt paint masks), as `terrainPatchComponentKeys` returns them.
 */
export function terrainMaterialComponentKey(recipe: TerrainMaterialRecipe, components: Record<string, string>): string {
  const read = ["height", ...recipe.dirt.paint.map((name) => `paint.${name}`)];
  const inputs = Object.fromEntries(read.map((name) => {
    const key = components[name];
    if (key === undefined) throw new Error(`terrain component '${name}' is missing`);
    return [name, key];
  }));
  return sha256Bytes(canonicalJson({ semantics: COMPONENT_SEMANTICS, recipe, inputs }));
}

// ---------- encoding ----------
function pngChunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]), out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
  return out;
}
/** Deterministic 8-bit RGBA PNG of the weights, filter 0, zlib level 9, no metadata; channels are linear weights. */
export function encodeTerrainMaterialPng(width: number, height: number, rgba: Uint8Array): Buffer {
  if (rgba.length !== width * height * 4) throw new Error("weight buffer does not match the image size");
  const header = Buffer.alloc(13), stride = width * 4 + 1, raw = Buffer.alloc(stride * height);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header.set([8, 6, 0, 0, 0], 8);
  for (let y = 0; y < height; y += 1) raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })), pngChunk("IEND", new Uint8Array())]);
}
/** Decodes what `encodeTerrainMaterialPng` wrote (filter 0 only). */
export function decodeTerrainMaterialPng(bytes: Uint8Array, width: number, height: number): Uint8Array {
  const buffer = Buffer.from(bytes), chunks: Buffer[] = [];
  for (let at = 8; at < buffer.length;) {
    const length = buffer.readUInt32BE(at), type = buffer.toString("latin1", at + 4, at + 8);
    if (type === "IDAT") chunks.push(buffer.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(chunks)), stride = width * 4 + 1, out = new Uint8Array(width * height * 4);
  if (raw.length !== stride * height) throw new Error("materials.png does not match the patch size");
  for (let y = 0; y < height; y += 1) {
    if (raw[y * stride] !== 0) throw new Error("materials.png uses a PNG filter this decoder does not read");
    out.set(raw.subarray(y * stride + 1, (y + 1) * stride), y * width * 4);
  }
  return out;
}
