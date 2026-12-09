// #952: the TypeScript and Python copies of rust-kernels' hash-kernels v1 reproduce its conformance vectors bit for
// bit. test/fixtures/hash-kernels/hash-v1.json is a byte-for-byte copy of rust-kernels'
// crates/hash-kernels/conformance/hash-v1.json at main f3c07f8 (rust-kernels#253); refresh it from there when the crate
// regenerates it, and a changed vector fails here until both copies follow.
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { readFileSync } from "node:fs";
import {
  KEY_DERIVATION_TAG, cellHash2, cellHash3, cellKey2, cellKey3, deriveKey, fmix64, lowbias32, pcg3d, pcg4d, splitmix64, streamKey, unitF32, unitF64,
} from "../src/hash-kernels.ts";
import { sha256Bytes } from "../src/hash.ts";

const root = path.resolve(import.meta.dir, "..");
const vectorsFile = path.join(root, "test", "fixtures", "hash-kernels", "hash-v1.json");
const bytes = readFileSync(vectorsFile);
const vectors = JSON.parse(bytes.toString("utf8"));
const f = vectors.functions;
const u64 = (text: string) => BigInt(text);
const hex = (text: string) => Uint8Array.from(Buffer.from(text, "hex"));

describe("hash-kernels v1 (TypeScript)", () => {
  test("the vendored vectors are rust-kernels' file at f3c07f8", () => {
    expect(vectors.schema).toBe("rust-kernels.hash-conformance.v1");
    expect(sha256Bytes(bytes)).toBe("2eef40db3276f8703ed7ab724cd2b14c6879cf98a043a25de15e62973f70b064");
    expect(Buffer.from(KEY_DERIVATION_TAG).toString("hex")).toBe(vectors.keyDerivationTag);
  });

  test("reproduces every vector bit for bit", () => {
    for (const c of f.pcg3d) expect(pcg3d(c.in)).toEqual(c.out);
    for (const c of f.pcg4d) expect(pcg4d(c.in)).toEqual(c.out);
    for (const c of f.lowbias32) expect(lowbias32(c.in)).toBe(c.out);
    for (const c of f.splitmix64) expect(splitmix64(u64(c.in))).toBe(u64(c.out));
    for (const c of f.fmix64) expect(fmix64(u64(c.in))).toBe(u64(c.out));
    for (const c of f.derive_key) expect(deriveKey(u64(c.in.parent), hex(c.in.domain), hex(c.in.label))).toBe(u64(c.out));
    for (const c of f.stream_key) expect(streamKey(u64(c.in.key), c.in.stream)).toBe(u64(c.out));
    for (const c of f.cell_hash2) expect(cellHash2(u64(c.in.key), c.in.ix, c.in.iy, c.in.stream)).toEqual(c.out);
    for (const c of f.cell_hash3) expect(cellHash3(u64(c.in.key), c.in.ix, c.in.iy, c.in.iz, c.in.stream)).toEqual(c.out);
    for (const c of f.unit_f32) expect(unitF32(c.in)).toBe(c.out);
    for (const c of f.unit_f64) expect(unitF64(u64(c.in))).toBe(c.out);
    // The cell keys are lanes 0 and 1 of the cell hashes, low word first.
    const [first] = f.cell_hash2, [first3] = f.cell_hash3;
    expect(cellKey2(u64(first.in.key), first.in.ix, first.in.iy, first.in.stream)).toBe(BigInt(first.out[0]) | (BigInt(first.out[1]) << 32n));
    expect(cellKey3(u64(first3.in.key), first3.in.ix, first3.in.iy, first3.in.iz, first3.in.stream)).toBe(BigInt(first3.out[0]) | (BigInt(first3.out[1]) << 32n));
  });

  test("strings derive as their UTF-8 bytes", () => {
    expect(deriveKey(7n, "placement", "rocks/talus")).toBe(deriveKey(7n, new TextEncoder().encode("placement"), new TextEncoder().encode("rocks/talus")));
  });
});

describe("hash-kernels v1 (Python)", () => {
  test("adapters/python/hash_kernels.py reproduces every vector bit for bit", () => {
    // Windows runners install Python as `python`; there is no `python3` there.
    const python = process.env.ASSET_TOOLING_PYTHON ?? (process.platform === "win32" ? "python" : "python3");
    const run = spawnSync(python, ["-I", path.join(root, "adapters", "python", "hash_kernels.py"), "conformance", vectorsFile], { encoding: "utf8" });
    expect(run.error).toBeUndefined();
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    const total = Object.values(f as Record<string, unknown[]>).reduce((sum, cases) => sum + cases.length, 0);
    expect(JSON.parse(run.stdout)).toEqual({ checked: total });
    // Starting Python on a hosted Windows runner can take over bun's default 5 s.
  }, 30_000);
});
