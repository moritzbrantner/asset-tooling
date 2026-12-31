// Compares two builds of a GLB whose textures Cycles baked: everything but the image pixels is byte-identical, and a handful
// of texels, whose rays graze an edge, may come out a few levels apart (mmorpg, kits/greyhaven-monsters.md#build).
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";

function glb(bytes: Buffer) {
  const length = bytes.readUInt32LE(12);
  return { json: JSON.parse(bytes.subarray(20, 20 + length).toString()), bin: bytes.subarray(20 + length + 8) };
}

/** The samples of an 8-bit, non-interlaced PNG (grey, RGB or RGBA), unfiltered. */
function decodePng(bytes: Buffer): Uint8Array {
  let offset = 8, width = 0, height = 0, channels = 0;
  const idat: Buffer[] = [];
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset), type = bytes.toString("latin1", offset + 4, offset + 8), data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      assert.equal(data[8], 8, "8-bit PNG");
      channels = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[data[9]!]!;
    } else if (type === "IDAT") idat.push(data);
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = width * channels, out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]!, row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? out[y * stride + x - channels]! : 0, b = y ? out[(y - 1) * stride + x]! : 0;
      const c = x >= channels && y ? out[(y - 1) * stride + x - channels]! : 0;
      const predict = filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1
        : filter === 4 ? ((pa, pb, pc) => (pa <= pb && pa <= pc ? a : pb <= pc ? b : c))(Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)) : 0;
      out[y * stride + x] = (row[x]! + predict) & 255;
    }
  }
  return out;
}

/** `first` and `second` are the same model but for a few baked texels. */
export function assertBakedReplay(first: Buffer, second: Buffer, name: string) {
  const a = glb(first), b = glb(second);
  // A PNG's compressed size may differ by a few bytes, shifting later views; everything else in the JSON is equal.
  const layoutFree = ({ bufferViews: _views, buffers: _buffers, ...rest }: any) => rest;
  assert.deepEqual(layoutFree(a.json), layoutFree(b.json), `${name} glTF JSON`);
  assert.equal(a.json.bufferViews.length, b.json.bufferViews.length);
  const images = new Set((a.json.images ?? []).map((image: any) => image.bufferView));
  const slice = (file: ReturnType<typeof glb>, index: number) => {
    const view = file.json.bufferViews[index];
    return file.bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
  };
  for (const index of (a.json.bufferViews as any[]).keys()) {
    const left = slice(a, index), right = slice(b, index);
    if (!images.has(index)) { assert.ok(left.equals(right), `${name} bufferView ${index} is byte-identical`); continue; }
    const [p, q] = [decodePng(left), decodePng(right)];
    assert.equal(p.length, q.length);
    let off = 0, worst = 0;
    for (let i = 0; i < p.length; i += 1) if (p[i] !== q[i]) { off += 1; worst = Math.max(worst, Math.abs(p[i]! - q[i]!)); }
    // Cycles bakes differ in a handful of texels between runs (mmorpg, kits/greyhaven-monsters.md#build): few, and by a few levels.
    assert.ok(worst <= 8 && off <= p.length * 1e-4, `${name} image view ${index}: ${off} samples differ by up to ${worst}`);
  }
}
