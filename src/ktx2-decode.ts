// KTX2 (Basis Universal) decoding through three's Basis transcoder, in process: no `ktx` binary is needed. Review
// tools and the Blender-readable copy (#142) use it, because Blender's glTF importer cannot read KTX2.
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";

const RGBA32 = 13; // basisu transcoder_texture_format::cTFRGBA32

type Basis = { KTX2File: new (bytes: Uint8Array) => Ktx2File; initializeBasis(): void };
type Ktx2File = {
  isValid(): boolean; startTranscoding(): boolean; getWidth(): number; getHeight(): number; getLevels(): number; close(): void; delete(): void;
  getImageTranscodedSizeInBytes(level: number, layer: number, face: number, format: number): number;
  transcodeImage(dst: Uint8Array, level: number, layer: number, face: number, format: number, alphaForOpaque: number, c0: number, c1: number): number;
};

let basis: Promise<Basis> | undefined;
function transcoder(): Promise<Basis> {
  basis ??= (async () => {
    const require = createRequire(import.meta.url);
    const factory = require("three/examples/jsm/libs/basis/basis_transcoder.js") as (options: { wasmBinary: Uint8Array }) => Promise<Basis>;
    const wasmBinary = new Uint8Array(await readFile(require.resolve("three/examples/jsm/libs/basis/basis_transcoder.wasm")));
    const module = await factory({ wasmBinary });
    module.initializeBasis();
    return module;
  })();
  return basis;
}

/**
 * A KTX2 image's RGBA at the finest mip level whose longest edge is at most `maxEdge` (the smallest level when none
 * is; `Infinity` for the full-resolution level), row 0 at the top. The bytes are the stored values: sRGB-encoded for
 * colour textures, linear for data textures. Reading a coarser level instead of downsampling the full one keeps a
 * 2048 px texture's analysis at a few hundred KB (the style conformance check, #994).
 */
export async function ktx2Rgba(bytes: Uint8Array, maxEdge: number): Promise<{ width: number; height: number; rgba: Uint8Array; level: number; fullWidth: number; fullHeight: number }> {
  const { KTX2File } = await transcoder();
  const file = new KTX2File(bytes);
  try {
    if (!file.isValid() || !file.startTranscoding()) throw new Error("not a transcodable KTX2 image");
    const fullWidth = file.getWidth(), fullHeight = file.getHeight();
    let level = 0;
    while (level < file.getLevels() - 1 && Math.max(fullWidth >> level, fullHeight >> level) > maxEdge) level += 1;
    const width = Math.max(1, fullWidth >> level), height = Math.max(1, fullHeight >> level);
    const rgba = new Uint8Array(file.getImageTranscodedSizeInBytes(level, 0, 0, RGBA32));
    if (!file.transcodeImage(rgba, level, 0, 0, RGBA32, 0, -1, -1)) throw new Error("KTX2 transcode failed");
    return { width, height, rgba: rgba.subarray(0, width * height * 4), level, fullWidth, fullHeight };
  } finally {
    file.close();
    file.delete();
  }
}
