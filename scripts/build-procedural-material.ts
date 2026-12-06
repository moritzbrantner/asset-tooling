// Headless build of procedural material presets (#860, docs/procedural-materials.md):
//
//   bun scripts/build-procedural-material.ts [preset.json | recipe.json | directory ...] [--out <dir>] [--ktx2] [--evidence]
//     [--seeds <count> [--seed-group base|layer:<id>] [--sheet-cell 64|128|256]]
//
// With no arguments it builds every preset in examples/procedural-materials/presets/ and every layered recipe (#877) in
// examples/procedural-materials/recipes/; a recipe also writes each layer's mask. Each preset or recipe gets
// `<out>/<id>/` with one PNG per channel and `provenance.json` (generator name, version and source hash, the normalized
// preset and its hash, every channel's canonical RGBA8 and PNG hashes). `--ktx2` also encodes the consumer textures with
// KTX-Software's `ktx` (ASSET_TOOLING_KTX or PATH) the way the released kits do, with wrapped mip filtering. The PNG and
// canonical hashes do not depend on the machine; KTX2 bytes depend on the recorded `ktx` version. `--evidence` (#880)
// also writes `evidence.json` (src/procedural-material-evidence.ts): validation and cost evidence, with the measured KTX2
// bytes and the encoder's mip-chain seams when `--ktx2` runs too. A failed report fails the command after every build.
// A derived preset (#878) resolves against the shipped presets and the presets named on the command line; provenance
// records its pinned parent chain, overrides and where each value comes from, and every build its texel density.
// `--seeds` also writes `seeds/sheet.png` and `seeds/seeds.json`: a contact sheet of reproducible seed variants
// (src/procedural-material-variants.ts) whose `sheetSha256` Material Studio reproduces.
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { canonicalJson } from "../src/canonical.ts";
import { sha256Bytes } from "../src/hash.ts";
import {
  MATERIAL_CHANNELS, MATERIAL_FAMILY_SPECS, PROCEDURAL_MATERIALS_GENERATOR, PROCEDURAL_MATERIALS_VERSION, generateMaterial,
  type MaterialChannel, type MaterialMaps, type MaterialPreset,
} from "../src/procedural-materials.ts";
import { parseRgba8Image } from "../src/image-rgba8.ts";
import {
  PROCEDURAL_MATERIAL_LAYERS_VERSION, PROCEDURAL_MATERIAL_RECIPE_SCHEMA, MaterialRecipeError, composeMaterial, normalizeMaterialRecipe, recipeScales,
  type LoadedMaterialGuide, type MaterialRecipe,
} from "../src/procedural-material-layers.ts";
import { ktxArguments } from "./pack-downloads.ts";
import {
  consumerTextures, levelSeams, materialEvidence, measureMaterial, mipSeamsPass, type MaterialEvidence, type MaterialInput, type MipSeamLevel,
} from "../src/procedural-material-evidence.ts";
import { isDerivedPreset, presetLibrary, resolveMaterialPreset, type PresetLibrary } from "../src/procedural-material-presets.ts";
import { texelDensity } from "../src/procedural-material-scale.ts";
import { seedContactSheet, seedGroups, seedVariant, variantDocument, type SeedGroup } from "../src/procedural-material-variants.ts";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
export const PRESET_DIRECTORY = path.join(root, "examples", "procedural-materials", "presets");
export const RECIPE_DIRECTORY = path.join(root, "examples", "procedural-materials", "recipes");
const GENERATOR_SOURCE = path.join(root, "src", "procedural-materials.ts");
const LAYERS_SOURCE = path.join(root, "src", "procedural-material-layers.ts");

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  return table;
})();
function crc32(bytes: Uint8Array) { let c = 0xffffffff; for (const b of bytes) c = CRC_TABLE[(c ^ b) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length), view = new DataView(out.buffer);
  view.setUint32(0, data.length); out.set(new TextEncoder().encode(type), 4); out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
/**
 * An opaque RGB PNG (colour type 2), or with `alpha` an RGBA one (colour type 6, the roof wear mask's A), with an sRGB
 * chunk only for colour images, zlib level 9.
 */
export function encodePng(size: number, rgba: Uint8Array, srgb: boolean, alpha = false): Uint8Array {
  return encodePngImage(size, size, rgba, srgb, alpha);
}
/** `encodePng` for a `width` × `height` image (the seed contact sheet, #878). */
export function encodePngImage(width: number, height: number, rgba: Uint8Array, srgb: boolean, alpha = false): Uint8Array {
  const n = alpha ? 4 : 3, raw = new Uint8Array(height * (width * n + 1));
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const o = y * (width * n + 1) + 1 + x * n, i = (y * width + x) * 4;
    for (let c = 0; c < n; c += 1) raw[o + c] = rgba[i + c]!;
  }
  const header = new Uint8Array(13), view = new DataView(header.buffer);
  view.setUint32(0, width); view.setUint32(4, height); header[8] = 8; header[9] = alpha ? 6 : 2;
  const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk("IHDR", header),
    ...(srgb ? [chunk("sRGB", Uint8Array.of(0))] : []), chunk("IDAT", new Uint8Array(deflateSync(raw, { level: 9 }))), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const p of parts) { out.set(p, offset); offset += p.length; }
  return out;
}

const COLOUR_CHANNELS = new Set<MaterialChannel>(["baseColor", "neutral"]);

function ktxVersion(ktx: string) {
  const run = spawnSync(ktx, ["--version"], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`${ktx} --version failed; set ASSET_TOOLING_KTX or put KTX-Software's ktx on PATH`);
  return run.stdout.trim();
}

/** A build; `evidence` is the report `--evidence` wrote (#880), with the measured KTX2 section when `--ktx2` ran too. */
export interface BuiltMaterial { preset: MaterialPreset; maps: MaterialMaps; provenance: Record<string, unknown>; recipe?: MaterialRecipe; evidence?: MaterialEvidence & { ktx2?: unknown } }

/**
 * Reads and verifies every guide a recipe declares (#140's convention): `read` gets the declared portable path, which
 * the caller resolves against the recipe's folder. Byte length and SHA-256 must match the declaration and the image must
 * be an opaque grayscale RGBA8 image of the declared size before anything is generated. Guides are never modified.
 */
export function loadMaterialRecipeGuides(recipe: MaterialRecipe, read: (file: string) => Uint8Array | undefined): Record<string, LoadedMaterialGuide> {
  const out: Record<string, LoadedMaterialGuide> = {};
  for (const [name, declared] of Object.entries(recipe.guides)) {
    const label = `guide ${name} (${declared.file})`, bytes = read(declared.file);
    if (bytes === undefined) throw new MaterialRecipeError(`${label} is missing`, `guides.${name}`);
    if (bytes.byteLength !== declared.bytes) throw new MaterialRecipeError(`${label} has ${bytes.byteLength} bytes, not the declared ${declared.bytes}`, `guides.${name}`);
    if (sha256Bytes(bytes) !== declared.sha256) throw new MaterialRecipeError(`${label} does not match its declared sha256`, `guides.${name}`);
    let image: ReturnType<typeof parseRgba8Image>;
    try { image = parseRgba8Image(bytes, { width: declared.width, height: declared.height }); } catch (error) {
      throw new MaterialRecipeError(`${label} is not a ${declared.width}×${declared.height} RGBA8 image: ${error instanceof Error ? error.message : String(error)}`, `guides.${name}`);
    }
    const values = new Uint8Array(image.width * image.height);
    for (let k = 0; k < values.length; k += 1) {
      const [r, g, b, a] = image.pixels.subarray(k * 4, k * 4 + 4);
      if (r !== g || r !== b || a !== 255) throw new MaterialRecipeError(`${label} pixel (${k % image.width}, ${Math.floor(k / image.width)}) is not opaque grayscale`, `guides.${name}`);
      values[k] = r!;
    }
    out[name] = { sha256: declared.sha256, width: image.width, height: image.height, values };
  }
  return out;
}

const isRecipe = (raw: unknown) => typeof raw === "object" && raw !== null && (raw as { schema?: unknown }).schema === PROCEDURAL_MATERIAL_RECIPE_SCHEMA;

/**
 * The presets a derived preset may extend (#878): every shipped preset, then `extra` documents (presets named on the
 * command line), which replace a shipped preset of the same id.
 */
export async function loadPresetLibrary(extra: readonly unknown[] = [], directory = PRESET_DIRECTORY): Promise<PresetLibrary> {
  const shipped = [];
  for (const file of (await readdir(directory)).filter((f) => f.endsWith(".json")).sort()) shipped.push(JSON.parse(await readFile(path.join(directory, file), "utf8")));
  const library = new Map(presetLibrary(shipped));
  for (const [id, doc] of presetLibrary(extra)) library.set(id, doc);
  return library;
}

export interface SeedSheetOptions { count: number; group?: SeedGroup; cell?: number }

/**
 * Builds a preset, or a layered recipe (#877). A recipe's guides are read relative to `directory` (its folder). Its
 * build adds each layer's mask as `<id>.mask.<layer>.png` and records the recipe, the layer module's version and source
 * hash, and how its scales resolved.
 */
export async function buildPreset(raw: unknown, outRoot: string, { ktx2 = false, evidence = false, generationsBefore = 0, generatorSha256, layersSha256, directory, library, seeds }: {
  ktx2?: boolean; evidence?: boolean; generationsBefore?: number; generatorSha256: string; layersSha256?: string; directory?: string;
  /** The presets a derived preset may extend; by default the shipped ones and `raw`. */
  library?: PresetLibrary;
  /** Also write a seed contact sheet (#878). */
  seeds?: SeedSheetOptions | undefined;
}): Promise<BuiltMaterial> {
  const recipe = isRecipe(raw) ? normalizeMaterialRecipe(raw) : undefined;
  const resolved = recipe ? undefined : resolveMaterialPreset(raw, library ?? (isDerivedPreset(raw) ? await loadPresetLibrary([raw]) : new Map()));
  const preset = recipe ? recipe.base : resolved!.preset;
  const id = recipe ? recipe.id : preset.id;
  let maps: MaterialMaps, masks: Record<string, Uint8Array> = {};
  const guides = recipe ? loadMaterialRecipeGuides(recipe, (file) => {
    if (!directory) return undefined;
    const full = path.join(directory, ...file.split("/"));
    return existsSync(full) ? new Uint8Array(readFileSync(full)) : undefined;
  }) : {};
  // With --evidence the material is generated three times (cold, shifted, replay) for the evidence report (#880).
  const input: MaterialInput = recipe ? { recipe } : { preset };
  const measured = evidence ? measureMaterial(input, { guides }) : undefined;
  if (measured) ({ masks, ...maps } = measured.maps);
  else if (recipe) ({ masks, ...maps } = composeMaterial(recipe, { guides }));
  else maps = generateMaterial(preset);
  const dir = path.join(outRoot, id);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const channels: Record<string, unknown> = {};
  for (const channel of MATERIAL_CHANNELS) {
    const pixels = maps[channel];
    if (!(pixels instanceof Uint8Array)) continue;
    const png = encodePng(maps.size, pixels, COLOUR_CHANNELS.has(channel), channel === "wearMask");
    const file = `${id}.${channel}.png`;
    await writeFile(path.join(dir, file), png);
    channels[channel] = {
      file, width: maps.size, height: maps.size, colourSpace: COLOUR_CHANNELS.has(channel) ? "srgb" : "linear",
      ...(channel === "normal" ? { normalYAxis: "positive" } : {}), canonicalRgba8Sha256: sha256Bytes(pixels), pngSha256: sha256Bytes(png),
    };
  }
  const maskFiles: Record<string, unknown> = {};
  for (const [layer, pixels] of Object.entries(masks)) {
    const png = encodePng(maps.size, pixels, false), file = `${id}.mask.${layer}.png`;
    await writeFile(path.join(dir, file), png);
    let sum = 0;
    for (let i = 0; i < pixels.length; i += 4) sum += pixels[i]!;
    maskFiles[layer] = { file, colourSpace: "linear", meanCoverage: Math.round(sum / (pixels.length / 4) / 255 * 1e4) / 1e4, canonicalRgba8Sha256: sha256Bytes(pixels), pngSha256: sha256Bytes(png) };
  }
  const spec = MATERIAL_FAMILY_SPECS[preset.family];
  const provenance: Record<string, unknown> = {
    schema: "procedural-material-build-v1",
    generator: { name: PROCEDURAL_MATERIALS_GENERATOR, version: PROCEDURAL_MATERIALS_VERSION, sourceSha256: generatorSha256 },
    ...(recipe
      ? { layers: { version: PROCEDURAL_MATERIAL_LAYERS_VERSION, sourceSha256: layersSha256 }, recipe, recipeSha256: sha256Bytes(canonicalJson(recipe)), scales: recipeScales(recipe) }
      : { preset, presetSha256: sha256Bytes(canonicalJson(preset)) }),
    ...(resolved?.extends ? { inheritance: { extends: resolved.extends, chain: resolved.chain, overrides: resolved.overrides, sources: resolved.sources } } : {}),
    texelDensity: texelDensity(recipe ? { recipe } : { preset }),
    consumer: spec.consumer, ...(spec.garmentFamily ? { garmentFamily: spec.garmentFamily, meanShade: maps.meanShade } : {}),
    channels, ...(recipe ? { masks: maskFiles } : {}), png: { encoder: "zlib-deflate-level-9", zlib: process.versions.zlib },
  };
  if (seeds) provenance.seeds = await writeSeedSheet(recipe ? { recipe } : { preset }, path.join(dir, "seeds"), seeds, guides);
  const encodedMips: Record<string, MipSeamLevel[]> = {};
  if (ktx2) {
    const ktx = process.env.ASSET_TOOLING_KTX ?? "ktx";
    const encoded: Record<string, unknown> = {};
    for (const target of consumerTextures(preset)) {
      const png = path.join(dir, `${id}.${target.channel}.png`);
      const file = `${id}.${target.channel}.ktx2`;
      const size = target.size === maps.size ? undefined : { width: target.size, height: target.size };
      const run = spawnSync(ktx, ktxArguments(target.encoding, png, path.join(dir, file), size, { mipmapWrap: "wrap" }), { encoding: "utf8" });
      if (run.status !== 0) throw new Error(`ktx create failed for ${file}: ${run.stderr}`);
      const bytes = await readFile(path.join(dir, file));
      encoded[target.channel] = { file, encoding: target.encoding, size: target.size, bytes: bytes.length, sha256: sha256Bytes(bytes) };
      if (evidence) encodedMips[target.channel] = levelSeams(await ktx2Levels(ktx, path.join(dir, file), target.size), target.channel === "wearMask" ? [0, 1, 2, 3] : [0, 1, 2]);
    }
    provenance.ktx2 = { tool: ktxVersion(ktx), mipmapWrap: "wrap", files: encoded };
  }
  if (measured) {
    const report = await materialEvidence(input, measured, { hash: sha256Bytes, environment: `bun ${Bun.version} (${process.platform}-${process.arch})`, generationsBefore });
    const files = provenance.ktx2 as { tool: string; files: Record<string, { file: string; encoding: string; size: number; bytes: number }> } | undefined;
    const written = {
      ...report,
      // Measured here only: the browser has no KTX2 encoder. Outside evidenceSha256, since the bytes depend on the ktx version.
      ...(files ? {
        ktx2: {
          basis: "measured" as const, tool: files.tool, mipmapWrap: "wrap",
          files: Object.fromEntries(Object.entries(files.files).map(([channel, f]) => [channel, { ...f, mips: encodedMips[channel], mipSeamsPass: mipSeamsPass(encodedMips[channel] ?? []) }])),
          totalBytes: Object.values(files.files).reduce((sum, f) => sum + f.bytes, 0),
        },
      } : {}),
    };
    await writeFile(path.join(dir, "evidence.json"), JSON.stringify(written, null, 2) + "\n");
    provenance.evidence = { file: "evidence.json", evidenceSha256: report.evidenceSha256, pass: report.pass };
    await writeFile(path.join(dir, "provenance.json"), JSON.stringify(provenance, null, 2) + "\n");
    return { preset, maps, provenance, evidence: written, ...(recipe ? { recipe } : {}) };
  }
  await writeFile(path.join(dir, "provenance.json"), JSON.stringify(provenance, null, 2) + "\n");
  return { preset, maps, provenance, ...(recipe ? { recipe } : {}) };
}

/**
 * Writes a seed contact sheet (#878) into `dir`: `sheet.png` and `seeds.json` (the sheet's description, `sheetSha256`
 * and, per cell, the document that reproduces its variant: a derived preset or a complete recipe).
 */
export async function writeSeedSheet(source: Parameters<typeof seedContactSheet>[0], dir: string, { count, group = "base", cell = 128 }: SeedSheetOptions, guides: Record<string, LoadedMaterialGuide> = {}) {
  if (!seedGroups(source).includes(group)) throw new Error(`${source.recipe?.id ?? source.preset!.id} has no seed group ${group} (it has ${seedGroups(source).join(", ")})`);
  const { sheet, pixels } = seedContactSheet(source, { group, count, cell, guides });
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "sheet.png"), encodePngImage(sheet.width, sheet.height, pixels, true));
  const documents = sheet.cells.map((c) => variantDocument(source, seedVariant(source, group, c.index)));
  await writeFile(path.join(dir, "seeds.json"), JSON.stringify({ ...sheet, image: "sheet.png", documents }, null, 2) + "\n");
  return { file: "seeds/seeds.json", image: "seeds/sheet.png", group, count, sheetSha256: sheet.sheetSha256 };
}

/** Every level of a square KTX2 file down to 8², transcoded to RGBA8 by `ktx extract`. */
async function ktx2Levels(ktx: string, file: string, size: number) {
  const levels: { size: number; pixels: Uint8Array }[] = [];
  const scratch = await mkdtemp(path.join(tmpdir(), "material-evidence-"));
  try {
    for (let level = 0, s = size; s >= 8; level += 1, s >>= 1) {
      const raw = path.join(scratch, `${level}.raw`);
      const run = spawnSync(ktx, ["extract", "--level", String(level), "--transcode", "rgba8", "--raw", file, raw], { encoding: "utf8" });
      if (run.status !== 0) throw new Error(`ktx extract failed for level ${level} of ${file}: ${run.stderr}`);
      const pixels = new Uint8Array(await readFile(raw));
      if (pixels.length !== s * s * 4) throw new Error(`level ${level} of ${file} has ${pixels.length} bytes, not ${s}² RGBA8`);
      levels.push({ size: s, pixels });
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  return levels;
}

/** Preset and recipe files named on the command line (files or directories of `*.json`), or every shipped preset and recipe. */
export async function presetFiles(args: readonly string[]): Promise<string[]> {
  const inputs = args.length ? args : [PRESET_DIRECTORY, RECIPE_DIRECTORY];
  const files: string[] = [];
  for (const input of inputs) {
    if ((await stat(input)).isDirectory()) files.push(...(await readdir(input)).filter((f) => f.endsWith(".json")).sort().map((f) => path.join(input, f)));
    else files.push(input);
  }
  return files;
}

const BUILD_USAGE = "usage: bun scripts/build-procedural-material.ts [preset.json | recipe.json | directory ...] [--out <dir>] [--ktx2] [--evidence]\n"
  + "  [--seeds <count> [--seed-group base|layer:<id>] [--sheet-cell 64|128|256]]";

if (import.meta.main) {
  const args = process.argv.slice(2);
  const VALUE_OPTIONS = ["--out", "--seeds", "--seed-group", "--sheet-cell"], inputs: string[] = [], values: Record<string, string> = {};
  for (let i = 0; i < args.length; i += 1) {
    if (VALUE_OPTIONS.includes(args[i]!)) {
      // A missing value is a usage error, not a crash (#873).
      if (args[i + 1] === undefined || args[i + 1]!.startsWith("--")) {
        console.error(`${args[i]} needs a value\n${BUILD_USAGE}`);
        process.exit(2);
      }
      values[args[i]!] = args[i + 1]!; i += 1;
    } else if (args[i] !== "--ktx2" && args[i] !== "--evidence") inputs.push(args[i]!);
  }
  const out = path.resolve(values["--out"] ?? path.join(root, ".artifacts", "procedural-materials", "build"));
  const ktx2 = args.includes("--ktx2"), evidence = args.includes("--evidence");
  const seeds: SeedSheetOptions | undefined = values["--seeds"] === undefined ? undefined
    : { count: Number(values["--seeds"]), group: (values["--seed-group"] ?? "base") as SeedGroup, cell: Number(values["--sheet-cell"] ?? 128) };
  const generatorSha256 = sha256Bytes(await readFile(GENERATOR_SOURCE));
  const layersSha256 = sha256Bytes(await readFile(LAYERS_SOURCE));
  const summary: Record<string, unknown>[] = [];
  let generationsBefore = 0, failed = 0;
  const files = await presetFiles(inputs);
  const documents = await Promise.all(files.map(async (file) => JSON.parse(await readFile(file, "utf8"))));
  // Presets named here may extend each other and the shipped presets (#878).
  const library = await loadPresetLibrary(documents.filter((doc) => !isRecipe(doc)));
  for (const [k, file] of files.entries()) {
    const started = performance.now();
    const built = await buildPreset(documents[k], out, { ktx2, evidence, generationsBefore, generatorSha256, layersSha256, directory: path.dirname(file), library, seeds });
    generationsBefore += evidence ? 3 : 1;
    const channels = built.provenance.channels as Record<string, { canonicalRgba8Sha256: string }>;
    const id = built.recipe?.id ?? built.preset.id;
    const inheritance = built.provenance.inheritance as { chain: { id: string }[] } | undefined;
    console.log(`${id}${built.recipe ? ` (recipe, ${built.recipe.layers.length} layers)` : ""}${inheritance ? ` (extends ${inheritance.chain.map((p) => p.id).join(" → ")})` : ""}: ${built.maps.size}² in ${Math.round(performance.now() - started)} ms, baseColor ${channels.baseColor!.canonicalRgba8Sha256.slice(0, 12)}`);
    const sheet = built.provenance.seeds as { group: string; count: number; sheetSha256: string } | undefined;
    if (sheet) console.log(`  seeds ${sheet.group} ×${sheet.count}: sheet ${sheet.sheetSha256.slice(0, 16)} (${id}/seeds/sheet.png)`);
    if (built.evidence) {
      const e = built.evidence, kib = (bytes: number) => `${(bytes / 1024).toFixed(0)} KiB`;
      const measuredKtx2 = (e.ktx2 as { totalBytes?: number } | undefined)?.totalBytes;
      if (!e.pass) failed += 1;
      console.log(`  evidence ${e.pass ? "pass" : "FAIL"} ${e.evidenceSha256.slice(0, 16)}: replay ${e.replay.identical ? "identical" : "DIFFERS"}, tiling ${e.tiling.pass ? "exact" : "FAIL"}, normals ${e.normals.pass ? "valid" : "FAIL"} (y ${e.normals.yAxis.fromHeight}), mips ${e.mips.pass ? "no seam" : "SEAM"}, controls ${e.controls.controls.filter((c) => c.rejected).length}/${e.controls.controls.length} rejected; `
        + `est. GPU ${kib(e.residency.totalBytes)} (${kib(e.residency.uncompressedBytes)} as RGBA8)${measuredKtx2 !== undefined ? `, KTX2 ${kib(measuredKtx2)} measured` : ""}; cold ${e.timings.coldMs} ms, warm ${e.timings.warmMedianMs} ms`);
    }
    summary.push({
      id, family: built.preset.family, ...(built.recipe ? { recipeSha256: built.provenance.recipeSha256 } : { presetSha256: built.provenance.presetSha256 }), channels,
      ...(built.evidence ? { evidence: { evidenceSha256: built.evidence.evidenceSha256, pass: built.evidence.pass } } : {}),
    });
  }
  await writeFile(path.join(out, "builds.json"), JSON.stringify({ generator: { name: PROCEDURAL_MATERIALS_GENERATOR, version: PROCEDURAL_MATERIALS_VERSION, sourceSha256: generatorSha256 }, layers: { version: PROCEDURAL_MATERIAL_LAYERS_VERSION, sourceSha256: layersSha256 }, presets: summary }, null, 2) + "\n");
  console.log(`wrote ${summary.length} presets and recipes to ${out}`);
  // Every output is written first; a failed evidence report then fails the command.
  if (failed) { console.error(`${failed} evidence report(s) failed; see <id>/evidence.json`); process.exitCode = 1; }
}
