// The seed function every procedural step draws its numbers from (Decision 5.1.i1121, asset-tooling#1121).
//
// seeded(seed, slot, index) = hash(index, hash(slot, seed)) mod 2^24 / 2^24, where hash is Blender's Hash Value node
// on integers: Bob Jenkins' lookup3, hash(value, seed) = lookup3(lookup3(value), seed). The Geometry Nodes library's
// Seeded Value group (adapters/blender/geometry_nodes/core.py) and adapters/blender/seeded.py compute the same numbers;
// test/blender/recipes/geometry-nodes.test.ts compares all three bit for bit.

const MASK = 0xffffffff;
/** 2^24: the low 24 bits of a hash, which a float32 holds exactly. */
export const SEEDED_RANGE = 16777216;

function rotate(x: number, k: number) {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

/** lookup3's `final` mix of three 32-bit words; returns c. */
function final(a: number, b: number, c: number) {
  c = (c ^ b) >>> 0; c = (c - rotate(b, 14)) >>> 0;
  a = (a ^ c) >>> 0; a = (a - rotate(c, 11)) >>> 0;
  b = (b ^ a) >>> 0; b = (b - rotate(a, 25)) >>> 0;
  c = (c ^ b) >>> 0; c = (c - rotate(b, 16)) >>> 0;
  a = (a ^ c) >>> 0; a = (a - rotate(c, 4)) >>> 0;
  b = (b ^ a) >>> 0; b = (b - rotate(a, 14)) >>> 0;
  c = (c ^ b) >>> 0; c = (c - rotate(b, 24)) >>> 0;
  return c;
}

function word(value: number, name: string) {
  if (!Number.isInteger(value) || value < -2147483648 || value > MASK) throw new Error(`${name} must be a 32-bit integer`);
  return value >>> 0;
}

/** lookup3 of one or two 32-bit words, as Blender's noise::hash computes it. */
export function lookup3(kx: number, ky?: number) {
  const words = ky === undefined ? 1 : 2;
  let a = (0xdeadbeef + (words << 2) + 13) >>> 0;
  let b = a;
  const c = a;
  if (ky !== undefined) b = (b + word(ky, "ky")) >>> 0;
  a = (a + word(kx, "kx")) >>> 0;
  return final(a, b, c);
}

/** Blender's Hash Value node on an integer value with a seed, as an unsigned 32-bit number. */
export function hashValue(value: number, seed: number) {
  return lookup3(lookup3(word(value, "value")), word(seed, "seed"));
}

/** The seed function in [0, 1): exact, since the low 24 bits of the hash divided by 2^24 is a float32. */
export function seededUnit(seed: number, slot: number, index: number) {
  return (hashValue(index, hashValue(slot, seed)) % SEEDED_RANGE) / SEEDED_RANGE;
}

/** The seed function mapped to [min, max) in float32 arithmetic, as Seeded Value computes it. */
export function seeded(seed: number, slot: number, index: number, min = 0, max = 1) {
  const low = Math.fround(min);
  const span = Math.fround(Math.fround(max) - low);
  return Math.fround(Math.fround(seededUnit(seed, slot, index) * span) + low);
}
