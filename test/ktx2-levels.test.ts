// A texture loses its finest levels without being encoded again (src/ktx2-levels.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { ktx2AtMost, ktx2Size } from "../src/ktx2-levels.js";

/** A plain KTX2 file whose levels hold their own number, `global` bytes of supercompression data beside them. */
function made(width: number, levels: number, scheme = 0, global = new Uint8Array(0)): Uint8Array {
  const index = 80 + levels * 24, sizes = Array.from({ length: levels }, (_, i) => Math.max(1, width >> i) * 16);
  const start = index + 16 + global.byteLength, bytes = new Uint8Array(start + sizes.reduce((sum, size) => sum + size, 0)), view = new DataView(bytes.buffer);
  bytes.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
  [[20, width], [24, width], [36, 1], [40, levels], [44, scheme], [48, index], [52, 16]].forEach(([at, value]) => view.setUint32(at!, value!, true));
  view.setBigUint64(64, BigInt(global.byteLength ? index + 16 : 0), true);
  view.setBigUint64(72, BigInt(global.byteLength), true);
  bytes.set(global, index + 16);
  let at = start;
  for (let i = levels - 1; i >= 0; i -= 1) {
    view.setBigUint64(80 + i * 24, BigInt(at), true);
    view.setBigUint64(88 + i * 24, BigInt(sizes[i]!), true);
    bytes.fill(i + 1, at, at + sizes[i]!);
    at += sizes[i]!;
  }
  return bytes;
}

const level = (bytes: Uint8Array, i: number) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset), at = Number(view.getBigUint64(80 + i * 24, true));
  return bytes.subarray(at, at + Number(view.getBigUint64(88 + i * 24, true)));
};

test("the finest levels go and the others stay byte for byte", () => {
  const small = ktx2AtMost(made(256, 9), 64);
  assert.deepEqual(ktx2Size(small), { width: 64, height: 64, levels: 7 });
  for (let i = 0; i < 7; i += 1) assert.ok(level(small, i).length === Math.max(1, 64 >> i) * 16 && level(small, i).every((byte) => byte === i + 3), `level ${i}`);
});

test("a texture that is small enough stays as it is", () => {
  const bytes = made(64, 7);
  assert.equal(ktx2AtMost(bytes, 64), bytes);
});

test("BasisLZ keeps its code books and loses the images of the levels that go", () => {
  const global = Uint8Array.from([...new Array<number>(20).fill(200), ...Array.from({ length: 4 }, (_, i) => new Array<number>(20).fill(i)).flat(), 7, 7]);
  const small = ktx2AtMost(made(8, 4, 1, global), 2), view = new DataView(small.buffer);
  const at = Number(view.getBigUint64(64, true)), kept = small.subarray(at, at + Number(view.getBigUint64(72, true)));
  assert.deepEqual([...kept], [...global.subarray(0, 20), ...global.subarray(60)]);
});

test("another file is refused", () => {
  assert.throws(() => ktx2AtMost(new Uint8Array(100), 4), /not a KTX2 file/);
});
