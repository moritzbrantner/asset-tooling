// Prepares a licensed reference texture for reference-guided fitting (#882, docs/procedural-materials.md#reference-guided-fitting):
//
//   bun scripts/build-material-fit-reference.ts [--check]
//
// Reads each declared reference's Poly Haven maps from the hydrated, verified catalog (`git lfs pull --include=
// "assets/canonical/poly-haven.rock-face-03-*/**"`; a pointer or a byte that differs from the catalog pin fails),
// decodes them with FFmpeg and reduces them with src/procedural-material-fit.ts's box filters to the fit size. It writes
// two `rgba8+json` images and a descriptor into examples/procedural-materials/fits/references/: `<id>.surface.rgba8.json`
// (sRGB colour, height in A: the displacement normalised from its 1st to its 99th percentile, as the terrain build does),
// `<id>.detail.rgba8.json` (the OpenGL normal, roughness in A) and `<id>.json` (tile, size, regions, the image pins and
// the provenance: catalog ids, SHA-256, licence, author and the decoder). The committed images are what the fit reads,
// so fitting never needs LFS, FFmpeg or the network. `--check` rebuilds and compares instead of writing.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createAssetCatalog } from "../src/catalog.js";
import { readAssetCatalogStorageSource } from "../src/catalog-storage.js";
import { encodeRgba8Image } from "../src/image-rgba8.ts";
import { sha256Bytes } from "../src/hash.ts";
import { PROCEDURAL_MATERIAL_FIT_REFERENCE_SCHEMA, reduceColour, reduceNormal, type FitRegion } from "../src/procedural-material-fit.ts";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const OUT = path.join(ROOT, "examples", "procedural-materials", "fits", "references");
const SOURCE = 2048;

/** The references prepared for fitting. The scan's maps by catalog source id; the left half trains, the right half is held out. */
export const FIT_REFERENCE_DECLARATIONS = [{
  id: "rock-face-03",
  label: "Rock Face 03 (Poly Haven, CC0): the Greyhaven terrain's rock layer",
  metresPerTile: 2.7,
  size: 256,
  maps: {
    colour: "poly-haven.rock-face-03-diff-2k-jpg",
    height: "poly-haven.rock-face-03-disp-2k-jpg",
    normal: "poly-haven.rock-face-03-nor-gl-2k-jpg",
    roughness: "poly-haven.rock-face-03-arm-2k-jpg",
  },
  regions: { train: { x: 0, y: 0, width: 128, height: 256 }, heldOut: { x: 128, y: 0, width: 128, height: 256 } } as Record<string, FitRegion>,
}] as const;

const ffmpeg = process.env.ASSET_TOOLING_FFMPEG ?? "ffmpeg";
function ffmpegVersion() {
  const run = spawnSync(ffmpeg, ["-version"], { encoding: "utf8" });
  if (run.status !== 0) throw new Error("FFmpeg is required (ASSET_TOOLING_FFMPEG or ffmpeg on PATH)");
  return run.stdout.split("\n")[0]!.trim();
}
/** Decodes an image to SOURCE² RGBA8 rows, top first (grey JPEGs expand to R = G = B). */
function decode(bytes: Uint8Array, label: string): Uint8Array {
  const run = spawnSync(ffmpeg, ["-v", "error", "-i", "pipe:0", "-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"], { input: bytes, maxBuffer: SOURCE * SOURCE * 4 + 1024 });
  if (run.status !== 0) throw new Error(`FFmpeg could not decode ${label}: ${run.stderr}`);
  if (run.stdout.length !== SOURCE * SOURCE * 4) throw new Error(`${label} is not ${SOURCE}² (decoded ${run.stdout.length} bytes)`);
  return new Uint8Array(run.stdout);
}

async function build() {
  const providers = JSON.parse(await readFile(path.join(ROOT, "catalog/providers.json"), "utf8"));
  const sources = JSON.parse(await readFile(path.join(ROOT, "catalog/sources.json"), "utf8"));
  const storage = JSON.parse(await readFile(path.join(ROOT, "catalog/storage.json"), "utf8"));
  const catalog = createAssetCatalog({ providers: providers.providers, sources: sources.sources });
  const decoder = ffmpegVersion();
  const files = new Map<string, Buffer>();
  for (const declaration of FIT_REFERENCE_DECLARATIONS) {
    const read = async (map: keyof typeof declaration.maps) => {
      const sourceId = declaration.maps[map];
      const { bytes, source } = await readAssetCatalogStorageSource({ catalog, storage, sourceId, storageRoot: ROOT });
      return { pixels: decode(bytes, sourceId), source: source as { id: string; source: { sha256: string; byteLength: number }; license: { spdx: string; evidenceUrl: string }; metadata?: { author?: string } } };
    };
    const colour = await read("colour"), height = await read("height"), normal = await read("normal"), roughness = await read("roughness");
    const factor = SOURCE / declaration.size, count = SOURCE * SOURCE;
    const surfaceFull = new Uint8Array(count * 4), detailFull = new Uint8Array(count * 4);
    for (let i = 0; i < count; i += 1) {
      const o = i * 4;
      surfaceFull[o] = colour.pixels[o]!; surfaceFull[o + 1] = colour.pixels[o + 1]!; surfaceFull[o + 2] = colour.pixels[o + 2]!; surfaceFull[o + 3] = height.pixels[o]!;
      // The ARM map: R occlusion, G roughness, B metal.
      detailFull[o] = normal.pixels[o]!; detailFull[o + 1] = normal.pixels[o + 1]!; detailFull[o + 2] = normal.pixels[o + 2]!; detailFull[o + 3] = roughness.pixels[o + 1]!;
    }
    const surface = reduceColour(surfaceFull, SOURCE, factor), detail = reduceNormal(detailFull, SOURCE, factor);
    // Height: the reduced displacement from its 1st to its 99th percentile (the terrain build's normalisation).
    const n = declaration.size * declaration.size, sorted = Array.from({ length: n }, (_, i) => surface[i * 4 + 3]!).sort((a, b) => a - b);
    const p1 = sorted[Math.floor(n * .01)]!, p99 = sorted[Math.floor(n * .99)]!;
    for (let i = 0; i < n; i += 1) surface[i * 4 + 3] = Math.round(255 * Math.min(1, Math.max(0, (surface[i * 4 + 3]! - p1) / Math.max(1, p99 - p1))));
    const surfaceBytes = encodeRgba8Image({ width: declaration.size, height: declaration.size, pixels: surface });
    const detailBytes = encodeRgba8Image({ width: declaration.size, height: declaration.size, pixels: detail });
    const image = (name: string, bytes: Buffer) => ({ file: `${declaration.id}.${name}.rgba8.json`, sha256: sha256Bytes(bytes), byteLength: bytes.length });
    const descriptor = {
      schema: PROCEDURAL_MATERIAL_FIT_REFERENCE_SCHEMA, id: declaration.id, label: declaration.label, metresPerTile: declaration.metresPerTile, size: declaration.size,
      surface: { ...image("surface", surfaceBytes), channels: "RGB sRGB base colour; A height (displacement, 1st–99th percentile)" },
      detail: { ...image("detail", detailBytes), channels: "RGB OpenGL (+Y) tangent-space normal; A linear roughness (the ARM map's G)" },
      regions: declaration.regions,
      provenance: {
        sources: (Object.entries({ colour, height, normal, roughness }) as [string, typeof colour][]).map(([map, { source }]) => ({
          map, id: source.id, sha256: source.source.sha256, byteLength: source.source.byteLength, spdx: source.license.spdx, evidenceUrl: source.license.evidenceUrl,
          ...(source.metadata?.author ? { author: source.metadata.author } : {}),
        })),
        decoder, sourceSize: SOURCE,
        method: `decoded to RGBA8 by FFmpeg, reduced ${factor}×${factor} by box filter (colour in linear light through the generator's sRGB tables; normals as unit vectors, renormalised; height and roughness linearly), height then normalised from its 1st (${p1}) to its 99th (${p99}) percentile`,
      },
    };
    files.set(`${declaration.id}.surface.rgba8.json`, surfaceBytes);
    files.set(`${declaration.id}.detail.rgba8.json`, detailBytes);
    files.set(`${declaration.id}.json`, Buffer.from(JSON.stringify(descriptor, null, 2) + "\n"));
  }
  return files;
}

if (import.meta.main) {
  const files = await build();
  if (process.argv.includes("--check")) {
    let stale = 0;
    for (const [name, bytes] of files) {
      const current = await readFile(path.join(OUT, name)).catch(() => null);
      if (!current || !Buffer.from(current).equals(bytes)) { console.error(`${name} differs from a rebuild`); stale += 1; }
    }
    if (stale) process.exit(1);
    console.log(`${files.size} fit reference files match a rebuild`);
  } else {
    await mkdir(OUT, { recursive: true });
    for (const [name, bytes] of files) await writeFile(path.join(OUT, name), bytes);
    console.log(`wrote ${[...files.keys()].join(", ")} to ${path.relative(ROOT, OUT)}`);
  }
}
