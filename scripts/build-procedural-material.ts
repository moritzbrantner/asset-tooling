// Headless build of procedural material presets (#860, docs/procedural-materials.md):
//
//   bun scripts/build-procedural-material.ts [preset.json | directory ...] [--out <dir>] [--ktx2]
//
// With no preset arguments it builds every preset in examples/procedural-materials/presets/. Each preset gets
// `<out>/<id>/` with one PNG per channel and `provenance.json` (generator name, version and source hash, the normalized
// preset and its hash, every channel's canonical RGBA8 and PNG hashes). `--ktx2` also encodes the consumer textures with
// KTX-Software's `ktx` (ASSET_TOOLING_KTX or PATH) the way the released kits do, with wrapped mip filtering. The PNG and
// canonical hashes do not depend on the machine; KTX2 bytes depend on the recorded `ktx` version.
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { canonicalJson } from "../src/canonical.ts";
import { sha256Bytes } from "../src/hash.ts";
import {
  MATERIAL_CHANNELS, MATERIAL_FAMILY_SPECS, PROCEDURAL_MATERIALS_GENERATOR, PROCEDURAL_MATERIALS_VERSION, generateMaterial, normalizeMaterialPreset,
  type MaterialChannel, type MaterialMaps, type MaterialPreset,
} from "../src/procedural-materials.ts";
import { ktxArguments, type TextureEncoding } from "./pack-downloads.ts";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
export const PRESET_DIRECTORY = path.join(root, "examples", "procedural-materials", "presets");
const GENERATOR_SOURCE = path.join(root, "src", "procedural-materials.ts");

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
  const n = alpha ? 4 : 3, raw = new Uint8Array(size * (size * n + 1));
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const o = y * (size * n + 1) + 1 + x * n, i = (y * size + x) * 4;
    for (let c = 0; c < n; c += 1) raw[o + c] = rgba[i + c]!;
  }
  const header = new Uint8Array(13), view = new DataView(header.buffer);
  view.setUint32(0, size); view.setUint32(4, size); header[8] = 8; header[9] = alpha ? 6 : 2;
  const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk("IHDR", header),
    ...(srgb ? [chunk("sRGB", Uint8Array.of(0))] : []), chunk("IDAT", new Uint8Array(deflateSync(raw, { level: 9 }))), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const p of parts) { out.set(p, offset); offset += p.length; }
  return out;
}

const COLOUR_CHANNELS = new Set<MaterialChannel>(["baseColor", "neutral"]);
/** The KTX2 files a consumer of the family would load, with the kits' encodings (src/ktx2-encodings.ts). */
function ktx2Targets(preset: MaterialPreset): { channel: MaterialChannel; encoding: TextureEncoding; size: number }[] {
  const spec = MATERIAL_FAMILY_SPECS[preset.family];
  if (spec.garmentFamily) {
    // The garment library's layers: neutral shading (ETC1S) and the normal (UASTC); roughness and metallic are scalars.
    return [{ channel: "neutral", encoding: "etc1s-srgb", size: preset.size }, { channel: "normal", encoding: "uastc", size: preset.size }];
  }
  // Terrain and scenery: colour, normal and the glTF metallicRoughness (ORM) map; terrain ships normals and ORM at half size.
  const half = spec.consumer === "terrain" ? Math.max(128, preset.size / 2) : preset.size;
  return [{ channel: "baseColor", encoding: "etc1s-srgb", size: preset.size }, { channel: "normal", encoding: "uastc", size: half }, { channel: "orm", encoding: "etc1s-linear", size: half },
    // Roofs: the wear mask as the Outpost kit ships it (UASTC, linear: its channels are independent thresholds).
    ...(preset.family === "roof" ? [{ channel: "wearMask" as const, encoding: "uastc" as const, size: preset.size }] : [])];
}

function ktxVersion(ktx: string) {
  const run = spawnSync(ktx, ["--version"], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`${ktx} --version failed; set ASSET_TOOLING_KTX or put KTX-Software's ktx on PATH`);
  return run.stdout.trim();
}

export interface BuiltMaterial { preset: MaterialPreset; maps: MaterialMaps; provenance: Record<string, unknown> }

export async function buildPreset(raw: unknown, outRoot: string, { ktx2 = false, generatorSha256 }: { ktx2?: boolean; generatorSha256: string }): Promise<BuiltMaterial> {
  const preset = normalizeMaterialPreset(raw);
  const maps = generateMaterial(preset);
  const dir = path.join(outRoot, preset.id);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const channels: Record<string, unknown> = {};
  for (const channel of MATERIAL_CHANNELS) {
    const pixels = maps[channel];
    if (!(pixels instanceof Uint8Array)) continue;
    const png = encodePng(maps.size, pixels, COLOUR_CHANNELS.has(channel), channel === "wearMask");
    const file = `${preset.id}.${channel}.png`;
    await writeFile(path.join(dir, file), png);
    channels[channel] = {
      file, width: maps.size, height: maps.size, colourSpace: COLOUR_CHANNELS.has(channel) ? "srgb" : "linear",
      ...(channel === "normal" ? { normalYAxis: "positive" } : {}), canonicalRgba8Sha256: sha256Bytes(pixels), pngSha256: sha256Bytes(png),
    };
  }
  const spec = MATERIAL_FAMILY_SPECS[preset.family];
  const provenance: Record<string, unknown> = {
    schema: "procedural-material-build-v1",
    generator: { name: PROCEDURAL_MATERIALS_GENERATOR, version: PROCEDURAL_MATERIALS_VERSION, sourceSha256: generatorSha256 },
    preset, presetSha256: sha256Bytes(canonicalJson(preset)),
    consumer: spec.consumer, ...(spec.garmentFamily ? { garmentFamily: spec.garmentFamily, meanShade: maps.meanShade } : {}),
    channels, png: { encoder: "zlib-deflate-level-9", zlib: process.versions.zlib },
  };
  if (ktx2) {
    const ktx = process.env.ASSET_TOOLING_KTX ?? "ktx";
    const encoded: Record<string, unknown> = {};
    for (const target of ktx2Targets(preset)) {
      const input = path.join(dir, `${preset.id}.${target.channel}.png`);
      const file = `${preset.id}.${target.channel}.ktx2`;
      const size = target.size === maps.size ? undefined : { width: target.size, height: target.size };
      const run = spawnSync(ktx, ktxArguments(target.encoding, input, path.join(dir, file), size, { mipmapWrap: "wrap" }), { encoding: "utf8" });
      if (run.status !== 0) throw new Error(`ktx create failed for ${file}: ${run.stderr}`);
      const bytes = await readFile(path.join(dir, file));
      encoded[target.channel] = { file, encoding: target.encoding, size: target.size, bytes: bytes.length, sha256: sha256Bytes(bytes) };
    }
    provenance.ktx2 = { tool: ktxVersion(ktx), mipmapWrap: "wrap", files: encoded };
  }
  await writeFile(path.join(dir, "provenance.json"), JSON.stringify(provenance, null, 2) + "\n");
  return { preset, maps, provenance };
}

/** Preset files named on the command line (files or directories of `*.json`), or every shipped preset. */
export async function presetFiles(args: readonly string[]): Promise<string[]> {
  const inputs = args.length ? args : [PRESET_DIRECTORY];
  const files: string[] = [];
  for (const input of inputs) {
    if ((await stat(input)).isDirectory()) files.push(...(await readdir(input)).filter((f) => f.endsWith(".json")).sort().map((f) => path.join(input, f)));
    else files.push(input);
  }
  return files;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const outIndex = args.indexOf("--out");
  const out = path.resolve(outIndex >= 0 ? args[outIndex + 1]! : path.join(root, ".artifacts", "procedural-materials", "build"));
  const ktx2 = args.includes("--ktx2");
  const inputs = args.filter((a, i) => a !== "--ktx2" && a !== "--out" && (outIndex < 0 || i !== outIndex + 1));
  const generatorSha256 = sha256Bytes(await readFile(GENERATOR_SOURCE));
  const summary: Record<string, unknown>[] = [];
  for (const file of await presetFiles(inputs)) {
    const started = performance.now();
    const built = await buildPreset(JSON.parse(await readFile(file, "utf8")), out, { ktx2, generatorSha256 });
    const channels = built.provenance.channels as Record<string, { canonicalRgba8Sha256: string }>;
    console.log(`${built.preset.id}: ${built.maps.size}² in ${Math.round(performance.now() - started)} ms, baseColor ${channels.baseColor!.canonicalRgba8Sha256.slice(0, 12)}`);
    summary.push({ id: built.preset.id, family: built.preset.family, presetSha256: built.provenance.presetSha256, channels });
  }
  await writeFile(path.join(out, "builds.json"), JSON.stringify({ generator: { name: PROCEDURAL_MATERIALS_GENERATOR, version: PROCEDURAL_MATERIALS_VERSION, sourceSha256: generatorSha256 }, presets: summary }, null, 2) + "\n");
  console.log(`wrote ${summary.length} presets to ${out}`);
}
