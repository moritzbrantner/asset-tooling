// Seeded lattice hashes for the image operations (#955): rust-kernels' hash-kernels v1 (src/hash-kernels.ts). An
// operation's decimal seed derives its key with `deriveKey`; a lattice point's bits are `cellHash2(key, x, y, stream)`,
// computed with each stream's key split once instead of per point. Read them from the top bits (`unitF32`, `>>> 24`),
// never with `%` or a low-bit mask.
import { deriveKey, pcg4dInto, streamKey } from "./hash-kernels.ts";

/** A stream's 64-bit key, as the two u32 words `cellHash2` feeds `pcg4d`. */
export interface LatticeStream { lo: number; hi: number }

/** The key of `seed` (its decimal text) for an operation: `deriveKey(0, "asset-tooling/<operation>", seed)`. */
export const latticeKey = (operation: string, seed: string) => deriveKey(0n, `asset-tooling/${operation}`, seed);

/** Stream `stream` of `key`: `streamKey(key, stream)` split into words. */
export function latticeStream(key: bigint, stream: number): LatticeStream {
  const k = streamKey(key, stream);
  return { lo: Number(k & 0xffffffffn), hi: Number(k >> 32n) };
}

const LANES = new Uint32Array(4);
/** `cellHash2(key, x, y, stream)` for a split stream: four lanes, reused by the next call. Signed coordinates wrap to u32. */
export function latticeLanes(stream: LatticeStream, x: number, y: number): Uint32Array {
  pcg4dInto(LANES, x >>> 0, y >>> 0, stream.lo, stream.hi);
  return LANES;
}
/** The top byte of lane 0 of a lattice point's hash. */
export const latticeByte = (stream: LatticeStream, x: number, y: number) => latticeLanes(stream, x, y)[0]! >>> 24;
