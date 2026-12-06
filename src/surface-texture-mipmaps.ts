// KTX2 mip chains for tileable surface channels (#131, docs/surface-textures.md#mipmaps). A surface tile is sampled
// with REPEAT, so its mips must be filtered as a periodic image: `ktx create --mipmap-wrap wrap`. The periodicity check
// encodes the tile and a copy rolled by half a tile, then requires every level of the second chain, rolled back, to
// equal the first. A filter that clamps at the edge fails it near the borders; the tile's interior is unaffected.
import path from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolveAssetObject, storeAssetObject } from "./asset-store.js";
import { encodeRgba8Image, parseRgba8Image, RGBA8_IMAGE_MEDIA_TYPE, type Rgba8Image } from "./image-rgba8.js";
import { executeImageEncodePngOperation } from "./image-codec-operations.js";
import { createAssetRef, type AssetRef } from "./operations.js";
import { ktxArguments, type MipmapWrap, type TextureEncoding } from "../scripts/pack-downloads.js";
import type { SurfaceChannel } from "./surface-texture-recipes.js";

/** Colour is sRGB; height, normal and roughness are linear data. UASTC keeps scalar detail that ETC1S blurs. */
export const SURFACE_CHANNEL_KTX_ENCODING: Readonly<Record<SurfaceChannel, TextureEncoding>> = Object.freeze({
  color: "uastc-srgb", height: "uastc", normal: "uastc", roughness: "uastc",
});

export type SurfaceMipLevel = { level: number; width: number; height: number; maxError: number; blockAligned: boolean };
export type SurfaceKtx2 = { bytes: Uint8Array; levels: Rgba8Image[] };

const ktxTool = () => process.env.ASSET_TOOLING_KTX ?? "ktx";
const isPowerOfTwo = (value: number) => Number.isInteger(value) && value > 0 && (value & (value - 1)) === 0;

async function run(args: string[]): Promise<void> {
  const child = Bun.spawn([ktxTool(), ...args], { stdout: "ignore", stderr: "pipe" });
  const [exitCode, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  if (exitCode !== 0) throw new Error(`ktx ${args[0]} failed: ${stderr.trim()}`);
}

/** The image rolled by (dx, dy) texels with wrap-around: texel (x, y) moves to ((x + dx) mod w, (y + dy) mod h). */
export function rollRgba8({ width, height, pixels }: Rgba8Image, dx: number, dy: number): Rgba8Image {
  const out = new Uint8Array(pixels.length);
  const sx = ((dx % width) + width) % width, sy = ((dy % height) + height) % height;
  for (let y = 0; y < height; y++) {
    const target = ((y + sy) % height) * width;
    for (let x = 0; x < width; x++) out.set(pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4), (target + (x + sx) % width) * 4);
  }
  return { width, height, pixels: out };
}

/**
 * Encode one canonical RGBA8 surface channel as KTX2 with a full mip chain, through the existing PNG encoder and
 * `ktxArguments`. Returns the file and every level transcoded back to RGBA8. Needs KTX-Software's `ktx`
 * (ASSET_TOOLING_KTX or PATH) and FFmpeg for the PNG step. Tile sides must be powers of two.
 */
export async function encodeSurfaceKtx2(
  root: string, { source, channel, mipmapWrap = "wrap" }: { source: AssetRef; channel: SurfaceChannel; mipmapWrap?: MipmapWrap },
): Promise<SurfaceKtx2> {
  return (await encodeSurfaceKtx2Chains(root, { source, channel, mipmapWraps: [mipmapWrap] }))[0]!;
}

/** `encodeSurfaceKtx2` once per mip filter, from one PNG: the FFmpeg step costs more than a ktx encode (#875). */
async function encodeSurfaceKtx2Chains(
  root: string, { source, channel, mipmapWraps }: { source: AssetRef; channel: SurfaceChannel; mipmapWraps: readonly MipmapWrap[] },
): Promise<SurfaceKtx2[]> {
  const encoding = SURFACE_CHANNEL_KTX_ENCODING[channel];
  if (!encoding) throw new Error(`unknown surface channel '${String(channel)}'`);
  const image = parseRgba8Image(await resolveAssetObject(root, source));
  if (!isPowerOfTwo(image.width) || !isPowerOfTwo(image.height)) throw new Error(`surface KTX2 needs power-of-two sides, not ${image.width}x${image.height}`);
  const png = createAssetRef((await executeImageEncodePngOperation(root, { inputs: { source }, parameters: { compressionLevel: 9 } })).outputs.output);
  const scratch = await mkdtemp(path.join(tmpdir(), "surface-ktx2-"));
  try {
    const input = path.join(scratch, "in.png");
    await writeFile(input, await resolveAssetObject(root, png));
    return await Promise.all(mipmapWraps.map(async (mipmapWrap, index) => {
      const output = path.join(scratch, `out-${index}.ktx2`), extracted = path.join(scratch, `levels-${index}`);
      await run(ktxArguments(encoding, input, output, undefined, { mipmapWrap }));
      // One extract writes every level as <extracted>/output_level<N>.raw; a call per level cost a process each (#875).
      await run(["extract", "--level", "all", "--transcode", "rgba8", "--raw", output, extracted]);
      const files = new Set(await readdir(extracted));
      const levels: Rgba8Image[] = [];
      for (let level = 0, width = image.width, height = image.height; ; level++, width = Math.max(1, width >> 1), height = Math.max(1, height >> 1)) {
        const name = `output_level${level}.raw`;
        if (!files.delete(name)) throw new Error(`ktx extracted no level ${level} (${width}x${height})`);
        const pixels = new Uint8Array(await readFile(path.join(extracted, name)));
        if (pixels.length !== width * height * 4) throw new Error(`ktx level ${level} has ${pixels.length} bytes, not ${width}x${height} RGBA8`);
        levels.push({ width, height, pixels });
        if (width === 1 && height === 1) break;
      }
      if (files.size) throw new Error(`ktx extracted levels past 1x1: ${[...files].sort().join(", ")}`);
      return { bytes: new Uint8Array(await readFile(output)), levels };
    }));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export type SurfaceMipPeriodicity = { ktx2: SurfaceKtx2; levels: SurfaceMipLevel[] };

/**
 * Per-level periodicity of a surface channel's KTX2 mip chain: the largest absolute byte difference between the
 * chain and the chain of the half-tile-rolled tile, rolled back. Zero means the level tiles exactly like its source.
 * `blockAligned` levels roll by whole 4x4 compression blocks, so block compression cannot cause a difference there.
 */
export async function surfaceMipPeriodicity(
  root: string, { source, channel, mipmapWrap = "wrap" }: { source: AssetRef; channel: SurfaceChannel; mipmapWrap?: MipmapWrap },
): Promise<SurfaceMipPeriodicity> {
  return (await surfaceMipPeriodicities(root, { source, channel, mipmapWraps: [mipmapWrap] }))[0]!;
}

/** `surfaceMipPeriodicity` for each mip filter, in order, sharing the tile's and the rolled tile's PNG encodes. */
export async function surfaceMipPeriodicities(
  root: string, { source, channel, mipmapWraps }: { source: AssetRef; channel: SurfaceChannel; mipmapWraps: readonly MipmapWrap[] },
): Promise<SurfaceMipPeriodicity[]> {
  const image = parseRgba8Image(await resolveAssetObject(root, source));
  const rolled = (await storeAssetObject(root, {
    bytes: encodeRgba8Image(rollRgba8(image, image.width / 2, image.height / 2)), kind: source.kind, mediaType: RGBA8_IMAGE_MEDIA_TYPE,
  })).asset;
  const [chains, shiftedChains] = await Promise.all([
    encodeSurfaceKtx2Chains(root, { source, channel, mipmapWraps }), encodeSurfaceKtx2Chains(root, { source: rolled, channel, mipmapWraps }),
  ]);
  return chains.map((ktx2, chain) => {
    const shifted = shiftedChains[chain]!;
    const levels = ktx2.levels.map((level, index) => {
      const back = rollRgba8(shifted.levels[index]!, -Math.floor(level.width / 2), -Math.floor(level.height / 2));
      let maxError = 0;
      for (let i = 0; i < level.pixels.length; i++) maxError = Math.max(maxError, Math.abs(level.pixels[i]! - back.pixels[i]!));
      return { level: index, width: level.width, height: level.height, maxError, blockAligned: level.width % 8 === 0 && level.height % 8 === 0 };
    });
    return { ktx2, levels };
  });
}
