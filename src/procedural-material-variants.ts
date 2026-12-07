// Seed variants and their contact sheet (#878): reproducible alternatives of one preset or layered recipe that differ in
// one named seed group only. Contract: docs/procedural-materials.md#seed-variants.
//
// A seed group is `base` (the base preset's seed: the surface, and through it the default pattern of every layer mask)
// or `layer:<id>` (that layer's own seeds: a material layer's preset seed and the seed of each noise or cells mask term),
// as terrain recipes give each detail layer its own seed group (#139). Variant 0 is the input itself, unchanged, so the
// first cell is the base's identity; variant k derives each seed from the old seed, the group name and k only, never from
// a shared random stream, so a variant does not move when the count, the order of layers or another group changes.
//
// The sheet is drawn with exact arithmetic (box filtering and a fixed light over the normal map; labels stay outside the
// pixels), so the CLI and Material Studio produce the same bytes and the same `sheetSha256`.
import { sha256 } from "./browser/node-crypto-shim.ts";
import { PROCEDURAL_MATERIALS_GENERATOR, generateMaterial, normalizeMaterialPreset, type MaterialMaps, type MaterialPreset } from "./procedural-materials.ts";
import { deriveKey } from "./hash-kernels.ts";
import { composeMaterial, normalizeMaterialRecipe, type LoadedMaterialGuide, type MaterialRecipe } from "./procedural-material-layers.ts";
import { canonicalSha256, derivePresetDocument, presetSha256, type DerivedPresetDocument } from "./procedural-material-presets.ts";

export const SEED_SHEET_SCHEMA = "procedural-material-seed-sheet-v1";
export const MAX_SEED_VARIANTS = 16;
export const SEED_SHEET_CELLS = [64, 128, 256] as const;
const GAP = 4, COLUMNS = 4, BACKGROUND = [27, 29, 26] as const;
/** The sheet's light, towards the upper left of the image (+Y up, OpenGL normals). */
const LIGHT = [-.4, .5, .768] as const;

export type SeedSource = { preset: MaterialPreset; recipe?: undefined } | { recipe: MaterialRecipe; preset?: undefined };
export type SeedGroup = "base" | `layer:${string}`;

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const variantLabel = (label: string, index: number, layer?: string) => `${label.slice(0, 80)}, ${layer ? `${layer} ` : ""}seed variant ${index}`;
const sourceId = (source: SeedSource) => (source.recipe ? source.recipe.id : source.preset.id);
const seeded = (source: "noise" | "cells" | string) => source === "noise" || source === "cells";

/** The seed groups an input has: `base`, and each layer with a seed of its own. */
export function seedGroups(source: SeedSource): SeedGroup[] {
  const layers = source.recipe?.layers ?? [];
  return ["base", ...layers.filter((l) => l.kind === "material" || l.mask.some((t) => seeded(t.source))).map((l): SeedGroup => `layer:${l.id}`)];
}

/**
 * Variant `index`'s seed for a seed that is `seed` in the input (variant 0); `bits` 16 for mask-term seeds. It is the
 * top `bits` of `deriveKey(seed, "asset-tooling/procedural-materials/variants", "<group>#<index>")` (#952).
 */
export function variantSeed(seed: number, group: string, index: number, bits: 16 | 32 = 32): number {
  if (index === 0) return seed;
  const key = deriveKey(BigInt(seed >>> 0), `${PROCEDURAL_MATERIALS_GENERATOR}/variants`, `${group}#${index}`);
  return Number(key >> BigInt(64 - bits));
}

export interface SeedVariant {
  index: number;
  id: string;
  source: SeedSource;
  /** Each seed the variant changes, by where it sits: `seed`, `<layer>.preset.seed`, `<layer>.mask[<n>].seed`. */
  seeds: Record<string, number>;
}

/** Variant `index` of `group`. Fails for an unknown group or an index outside 0–MAX_SEED_VARIANTS − 1. */
export function seedVariant(source: SeedSource, group: SeedGroup, index: number): SeedVariant {
  if (!seedGroups(source).includes(group)) throw new Error(`${sourceId(source)} has no seed group ${group} (it has ${seedGroups(source).join(", ")})`);
  if (!Number.isInteger(index) || index < 0 || index >= MAX_SEED_VARIANTS) throw new Error(`a variant index is 0–${MAX_SEED_VARIANTS - 1}`);
  if (index === 0) return { index, id: sourceId(source), source, seeds: {} };
  const suffix = group === "base" ? `v${index}` : `${group.slice(6)}.v${index}`;
  const id = `${sourceId(source)}.${suffix}`;
  if (id.length > 64) throw new Error(`the variant id ${id} is longer than 64 characters`);
  const seeds: Record<string, number> = {};
  if (source.preset) {
    seeds.seed = variantSeed(source.preset.seed, group, index);
    return { index, id, seeds, source: { preset: normalizeMaterialPreset({ ...source.preset, id, label: variantLabel(source.preset.label, index), seed: seeds.seed }) } };
  }
  const recipe = source.recipe;
  if (group === "base") {
    seeds.seed = variantSeed(recipe.base.seed, group, index);
    return { index, id, seeds, source: { recipe: normalizeMaterialRecipe({ ...recipe, id, label: variantLabel(recipe.label, index), base: { ...recipe.base, seed: seeds.seed } }) } };
  }
  const layerId = group.slice(6);
  const layers = recipe.layers.map((layer) => {
    if (layer.id !== layerId) return layer;
    const mask = layer.mask.map((term, t) => {
      if (!seeded(term.source)) return term;
      const seed = variantSeed(term.seed ?? 0, group, index, 16);
      seeds[`${layer.id}.mask[${t}].seed`] = seed;
      return { ...term, seed };
    });
    if (layer.kind !== "material") return { ...layer, mask };
    seeds[`${layer.id}.preset.seed`] = variantSeed(layer.preset.seed, group, index);
    return { ...layer, mask, preset: { ...layer.preset, seed: seeds[`${layer.id}.preset.seed`]! } };
  });
  return { index, id, seeds, source: { recipe: normalizeMaterialRecipe({ ...recipe, id, label: variantLabel(recipe.label, index, layerId), layers }) } };
}

/**
 * The document that reproduces a variant: for a preset, a derived preset (#878) that extends the input and overrides
 * only its seed (variant 0 is the input itself); for a recipe, the complete recipe under the variant's id.
 */
export function variantDocument(source: SeedSource, variant: SeedVariant): MaterialPreset | DerivedPresetDocument | MaterialRecipe {
  if (variant.source.recipe) return variant.source.recipe;
  return variant.index === 0 ? variant.source.preset : derivePresetDocument(source.preset!, variant.source.preset);
}

export interface SeedSheetCell {
  index: number;
  id: string;
  seeds: Record<string, number>;
  /** Top-left pixel of the cell in the sheet. */
  x: number; y: number;
  /** SHA-256 of the variant's effective preset or recipe (the CLI's presetSha256 / recipeSha256). */
  sha256: string;
  /** SHA-256 of the variant's canonical RGBA8 base colour. */
  baseColorSha256: string;
}
export interface SeedSheet {
  schema: typeof SEED_SHEET_SCHEMA;
  source: { id: string; kind: "preset" | "recipe"; sha256: string };
  group: SeedGroup;
  count: number;
  /** Cell edge in pixels: the tile, box-filtered to half the cell, drawn 2×2 so its wrap shows. */
  cell: number;
  columns: number;
  width: number;
  height: number;
  cells: SeedSheetCell[];
  /** SHA-256 of the sheet's RGBA8 pixels. */
  sheetSha256: string;
}

/** The base colour lit by a fixed light over the normal map, box-filtered from `maps.size` to `edge`. */
export function litThumbnail(maps: Pick<MaterialMaps, "size" | "baseColor" | "normal">, edge: number): Uint8Array {
  const size = maps.size, f = size / edge;
  if (!Number.isInteger(f) || f < 1) throw new Error(`a ${size}² map does not box-filter to ${edge}²`);
  const out = new Uint8Array(edge * edge * 4), area = f * f;
  for (let ty = 0; ty < edge; ty += 1) for (let tx = 0; tx < edge; tx += 1) {
    let r = 0, g = 0, b = 0;
    for (let y = ty * f; y < ty * f + f; y += 1) for (let x = tx * f; x < tx * f + f; x += 1) {
      const o = (y * size + x) * 4;
      const nx = maps.normal[o]! / 127.5 - 1, ny = maps.normal[o + 1]! / 127.5 - 1, nz = maps.normal[o + 2]! / 127.5 - 1;
      const d = nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2];
      const shade = .35 + .65 * (d < 0 ? 0 : d > 1 ? 1 : d);
      r += maps.baseColor[o]! * shade; g += maps.baseColor[o + 1]! * shade; b += maps.baseColor[o + 2]! * shade;
    }
    const o = (ty * edge + tx) * 4;
    out[o] = Math.min(255, Math.round(r / area)); out[o + 1] = Math.min(255, Math.round(g / area)); out[o + 2] = Math.min(255, Math.round(b / area)); out[o + 3] = 255;
  }
  return out;
}

/**
 * A contact sheet of `count` variants of `group` (variant 0, the input, first), each cell the lit tile drawn 2×2.
 * `onCell` reports progress. Recipes with saved guides need the verified `guides`, as composeMaterial does.
 */
export function seedContactSheet(source: SeedSource, { group = "base", count = 8, cell = 128, guides = {}, onCell }: {
  group?: SeedGroup; count?: number; cell?: number; guides?: Record<string, LoadedMaterialGuide>; onCell?: (done: number, count: number) => void;
} = {}): { sheet: SeedSheet; pixels: Uint8Array } {
  if (!Number.isInteger(count) || count < 1 || count > MAX_SEED_VARIANTS) throw new Error(`a sheet has 1–${MAX_SEED_VARIANTS} variants`);
  if (!(SEED_SHEET_CELLS as readonly number[]).includes(cell)) throw new Error(`a sheet cell is ${SEED_SHEET_CELLS.join(", ")} pixels`);
  const base = source.recipe ? source.recipe.base : source.preset;
  if (base.size < cell / 2) throw new Error(`a ${base.size}² material is smaller than half a ${cell}-pixel cell`);
  const columns = Math.min(count, COLUMNS), rows = Math.ceil(count / columns);
  const width = columns * cell + (columns + 1) * GAP, height = rows * cell + (rows + 1) * GAP;
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) { pixels[i * 4] = BACKGROUND[0]; pixels[i * 4 + 1] = BACKGROUND[1]; pixels[i * 4 + 2] = BACKGROUND[2]; pixels[i * 4 + 3] = 255; }
  const cells: SeedSheetCell[] = [], half = cell / 2;
  for (let index = 0; index < count; index += 1) {
    const variant = seedVariant(source, group, index);
    const maps = variant.source.recipe ? composeMaterial(variant.source.recipe, { guides }) : generateMaterial(variant.source.preset);
    const thumb = litThumbnail(maps, half);
    const x = GAP + (index % columns) * (cell + GAP), y = GAP + Math.floor(index / columns) * (cell + GAP);
    for (let py = 0; py < cell; py += 1) {
      const row = ((y + py) * width + x) * 4, src = (py % half) * half * 4;
      pixels.set(thumb.subarray(src, src + half * 4), row);
      pixels.set(thumb.subarray(src, src + half * 4), row + half * 4);
    }
    cells.push({
      index, id: variant.id, seeds: variant.seeds, x, y,
      sha256: variant.source.recipe ? canonicalSha256(variant.source.recipe) : presetSha256(variant.source.preset),
      baseColorSha256: hex(sha256(maps.baseColor)),
    });
    onCell?.(index + 1, count);
  }
  const sheet: SeedSheet = {
    schema: SEED_SHEET_SCHEMA,
    source: { id: sourceId(source), kind: source.recipe ? "recipe" : "preset", sha256: source.recipe ? canonicalSha256(source.recipe) : presetSha256(source.preset) },
    group, count, cell, columns, width, height, cells, sheetSha256: hex(sha256(pixels)),
  };
  return { sheet, pixels };
}
