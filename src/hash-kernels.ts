// The TypeScript copy of rust-kernels' `hash-kernels` v1 (moritzbrantner/rust-kernels#249, #253): integer-only,
// counter-based hashes and 64-bit key derivation, checked bit for bit against the crate's conformance vectors
// (test/fixtures/hash-kernels/hash-v1.json, test/hash-kernels.test.ts). The Python copy is
// adapters/python/hash_kernels.py, tested against the same file.
//
// Conventions, as in the Rust reference:
// - u32 values are numbers in 0..2^32 − 1; u64 values are bigints in 0..2^64 − 1.
// - Signed cell coordinates enter as their two's-complement u32 bits (`ix >>> 0`).
// - All arithmetic wraps modulo 2^32 (Math.imul, `| 0`) or 2^64 (BigInt.asUintN); no float touches a hash path.
//   Floats come only from finished hash bits, through `unitF32` and `unitF64`.
//
// `pcg3d` and `pcg4d` mix fully across neighbouring inputs (the low 16 bits of each lane). A flip of an input's high
// bits reaches only the output's higher bits: that is the published listing, kept for GPU parity. So take values from
// the top bits (`unitF32`, `unitF64`, or `h >>> (32 - n)` for an n-bit choice), never with `% n` or a low-bit mask.
// `deriveKey`, `streamKey` and the 64-bit finalisers mix fully.

const PCG_MULTIPLIER = 1_664_525;
const PCG_INCREMENT = 1_013_904_223;
const U64 = (x: bigint) => BigInt.asUintN(64, x);

/** SplitMix64's increment, floor(2^64 / φ) rounded to odd. */
export const GOLDEN_GAMMA = 0x9e3779b97f4a7c15n;
/** The domain tag of `deriveKey`, versioned: a change to what it returns bumps the suffix. */
export const KEY_DERIVATION_TAG = new TextEncoder().encode("rust-kernels.derive_key.v1");

/**
 * `pcg3d` (Jarzynski & Olano, JCGT 9(3), 2020) without allocating: the three output lanes go into `out`. This is the
 * form the hot loops use; `pcg3d` wraps it.
 */
export function pcg3dInto(out: Uint32Array | number[], a: number, b: number, c: number): void {
  let x = (Math.imul(a, PCG_MULTIPLIER) + PCG_INCREMENT) | 0;
  let y = (Math.imul(b, PCG_MULTIPLIER) + PCG_INCREMENT) | 0;
  let z = (Math.imul(c, PCG_MULTIPLIER) + PCG_INCREMENT) | 0;
  x = (x + Math.imul(y, z)) | 0;
  y = (y + Math.imul(z, x)) | 0;
  z = (z + Math.imul(x, y)) | 0;
  x ^= x >>> 16;
  y ^= y >>> 16;
  z ^= z >>> 16;
  x = (x + Math.imul(y, z)) | 0;
  y = (y + Math.imul(z, x)) | 0;
  z = (z + Math.imul(x, y)) | 0;
  out[0] = x >>> 0;
  out[1] = y >>> 0;
  out[2] = z >>> 0;
}

/** `pcg3d`: three 32-bit lanes in, three well-mixed lanes out; a bijection on 96 bits. */
export function pcg3d(v: readonly [number, number, number]): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  pcg3dInto(out, v[0], v[1], v[2]);
  return out;
}

/** `pcg4d` without allocating: the four output lanes go into `out`. */
export function pcg4dInto(out: Uint32Array | number[], a: number, b: number, c: number, d: number): void {
  let x = (Math.imul(a, PCG_MULTIPLIER) + PCG_INCREMENT) | 0;
  let y = (Math.imul(b, PCG_MULTIPLIER) + PCG_INCREMENT) | 0;
  let z = (Math.imul(c, PCG_MULTIPLIER) + PCG_INCREMENT) | 0;
  let w = (Math.imul(d, PCG_MULTIPLIER) + PCG_INCREMENT) | 0;
  x = (x + Math.imul(y, w)) | 0;
  y = (y + Math.imul(z, x)) | 0;
  z = (z + Math.imul(x, y)) | 0;
  w = (w + Math.imul(y, z)) | 0;
  x ^= x >>> 16;
  y ^= y >>> 16;
  z ^= z >>> 16;
  w ^= w >>> 16;
  x = (x + Math.imul(y, w)) | 0;
  y = (y + Math.imul(z, x)) | 0;
  z = (z + Math.imul(x, y)) | 0;
  w = (w + Math.imul(y, z)) | 0;
  out[0] = x >>> 0;
  out[1] = y >>> 0;
  out[2] = z >>> 0;
  out[3] = w >>> 0;
}

/** `pcg4d`: four 32-bit lanes in and out; a bijection on 128 bits. */
export function pcg4d(v: readonly [number, number, number, number]): [number, number, number, number] {
  const out: [number, number, number, number] = [0, 0, 0, 0];
  pcg4dInto(out, v[0], v[1], v[2], v[3]);
  return out;
}

/** Chris Wellons' `lowbias32`: a 32-bit bijective finaliser. */
export function lowbias32(value: number): number {
  let x = value | 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}

/** SplitMix64 as a stateless function: the generator's output for state `x`, `mix(x + GOLDEN_GAMMA)`. */
export function splitmix64(x: bigint): bigint {
  let z = U64(x + GOLDEN_GAMMA);
  z = U64((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
  z = U64((z ^ (z >> 27n)) * 0x94d049bb133111ebn);
  return z ^ (z >> 31n);
}

/** MurmurHash3's 64-bit finaliser: a bijection with fmix64(0) = 0. */
export function fmix64(value: bigint): bigint {
  let x = U64(value);
  x ^= x >> 33n;
  x = U64(x * 0xff51afd7ed558ccdn);
  x ^= x >> 33n;
  x = U64(x * 0xc4ceb9fe1a85ec53n);
  return x ^ (x >> 33n);
}

const FNV64_OFFSET = 0xcbf29ce484222325n;
const FNV64_PRIME = 0x100000001b3n;
const bytesOf = (value: Uint8Array | string) => (typeof value === "string" ? new TextEncoder().encode(value) : value);
function fnvBytes(hash: bigint, bytes: Uint8Array): bigint {
  for (const byte of bytes) hash = U64((hash ^ BigInt(byte)) * FNV64_PRIME);
  return hash;
}
function u64LittleEndian(value: bigint): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, U64(value), true);
  return out;
}
const fnvField = (hash: bigint, bytes: Uint8Array) => fnvBytes(fnvBytes(hash, u64LittleEndian(BigInt(bytes.length))), bytes);

/**
 * The key of `label` in `domain` below `parent`: a versioned, domain-separated hash of these inputs only. It hashes
 * `field(KEY_DERIVATION_TAG) ‖ parent (u64 LE) ‖ field(domain) ‖ field(label)`, with `field(b)` = `len(b) (u64 LE) ‖ b`,
 * by 64-bit FNV-1a, finished with `fmix64`. Strings are UTF-8.
 */
export function deriveKey(parent: bigint, domain: Uint8Array | string, label: Uint8Array | string): bigint {
  let hash = fnvField(FNV64_OFFSET, KEY_DERIVATION_TAG);
  hash = fnvBytes(hash, u64LittleEndian(parent));
  hash = fnvField(hash, bytesOf(domain));
  hash = fnvField(hash, bytesOf(label));
  return fmix64(hash);
}

/** An independent 64-bit key per numbered stream of `key`: `fmix64(key ^ splitmix64(stream))`. */
export function streamKey(key: bigint, stream: number): bigint {
  return fmix64(U64(key) ^ splitmix64(BigInt(stream >>> 0)));
}

const lo = (key: bigint) => Number(key & 0xffffffffn);
const hi = (key: bigint) => Number((key >> 32n) & 0xffffffffn);

/** 128 hash bits for cell (ix, iy) in `stream` of `key`: `pcg4d([ix, iy, k.lo, k.hi])`, k = streamKey(key, stream). */
export function cellHash2(key: bigint, ix: number, iy: number, stream: number): [number, number, number, number] {
  const k = streamKey(key, stream);
  return pcg4d([ix >>> 0, iy >>> 0, lo(k), hi(k)]);
}

/** 128 hash bits for cell (ix, iy, iz): `h = pcg4d([ix, iy, iz, k.lo])`, then `pcg4d([h0, h1, h2, h3 ^ k.hi])`. */
export function cellHash3(key: bigint, ix: number, iy: number, iz: number, stream: number): [number, number, number, number] {
  const k = streamKey(key, stream);
  const h = pcg4d([ix >>> 0, iy >>> 0, iz >>> 0, lo(k)]);
  return pcg4d([h[0], h[1], h[2], (h[3] ^ hi(k)) >>> 0]);
}

const join = (h: readonly number[]) => BigInt(h[0]!) | (BigInt(h[1]!) << 32n);
/** A 64-bit key for cell (ix, iy): lanes 0 (low word) and 1 of `cellHash2`. */
export const cellKey2 = (key: bigint, ix: number, iy: number, stream: number) => join(cellHash2(key, ix, iy, stream));
/** A 64-bit key for cell (ix, iy, iz): lanes 0 (low word) and 1 of `cellHash3`. */
export const cellKey3 = (key: bigint, ix: number, iy: number, iz: number, stream: number) => join(cellHash3(key, ix, iy, iz, stream));

/** A uniform value in [0, 1) from the top 24 bits of `bits`, `(bits >> 8) · 2^-24`: exact, an f32, never 1. */
export const unitF32 = (bits: number) => (bits >>> 8) * (1 / 16_777_216);
/** A uniform value in [0, 1) from the top 53 bits of `bits`, `(bits >> 11) · 2^-53`: exact and never 1. */
export const unitF64 = (bits: bigint) => Number(U64(bits) >> 11n) * (1 / 9_007_199_254_740_992);
