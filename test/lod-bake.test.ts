import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { decodePng, encodePng, LOD_BAKE_PAGE_EDGE, lodBakedVariant, lodBakePageEdge, packCells } from "../src/lod-bake.js";

test("baked levels pack largest first into aligned power-of-two cells, opening a page when one is full", () => {
  const sizes = [64, 512, 128, 512, 64, 512, 256, 512, 128];
  const cells = packCells(sizes);
  assert.equal(cells.length, sizes.length);
  cells.forEach((cell, index) => {
    assert.equal(cell.edge, sizes[index]);
    assert.equal(cell.x % cell.edge, 0, "a cell sits at a multiple of its edge, so its mips stay within it");
    assert.equal(cell.y % cell.edge, 0);
    assert.ok(cell.x + cell.edge <= LOD_BAKE_PAGE_EDGE && cell.y + cell.edge <= LOD_BAKE_PAGE_EDGE);
  });
  for (const [i, a] of cells.entries()) for (const b of cells.slice(i + 1)) {
    const apart = a.page !== b.page || a.x + a.edge <= b.x || b.x + b.edge <= a.x || a.y + a.edge <= b.y || b.y + b.edge <= a.y;
    assert.ok(apart, `cells ${JSON.stringify(a)} and ${JSON.stringify(b)} overlap`);
  }
  assert.deepEqual(cells.slice(0, 2).map((cell) => cell.page), [1, 0], "four 512 px cells fill the first page; the rest go on the second");
  assert.deepEqual(packCells([512, 512, 512, 512]).map((cell) => [cell.x, cell.y]), [[0, 0], [512, 0], [0, 512], [512, 512]]);
  assert.throws(() => packCells([96]), /power of two/);
  assert.throws(() => packCells([2048]), /power of two up to 1024/);
  assert.equal(lodBakedVariant("slate.lod2"), "slate.lod2.baked");
  assert.deepEqual([lodBakePageEdge([64]), lodBakePageEdge([128, 128, 64]), lodBakePageEdge(Array(9).fill(128).concat(Array(9).fill(64))), lodBakePageEdge(Array(40).fill(256))], [64, 256, 512, 1024]);
});

test("baked maps decode through every PNG filter and re-encode without alpha", () => {
  const edge = 4, pixels = new Uint8Array(edge * edge * 4).map((_, i) => (i * 37 + 11) & 255);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  const decoded = decodePng(encodePng(edge, pixels));
  assert.deepEqual([decoded.width, decoded.height], [edge, edge]);
  assert.deepEqual(decoded.pixels, pixels);
  // Rows filtered Sub, Up, Average and Paeth, as Blender writes them.
  const raw: number[] = [], stride = edge * 3, rgb = [...Array(edge * edge).keys()].flatMap((i) => [...pixels.subarray(i * 4, i * 4 + 3)]);
  const at = (x: number, y: number) => (x < 0 || y < 0 ? 0 : rgb[y * stride + x]!);
  for (let y = 0; y < edge; y += 1) {
    const filter = y % 4 + 1;
    raw.push(filter);
    for (let x = 0; x < stride; x += 1) {
      const a = at(x - 3, y), b = at(x, y - 1), c = at(x - 3, y - 1), p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      raw.push((rgb[y * stride + x]! - [0, a, b, (a + b) >> 1, paeth][filter]! + 256) & 255);
    }
  }
  const png = encodePng(edge, pixels), header = png.subarray(0, 33);
  const idat = deflateSync(Buffer.from(raw));
  const chunk = Buffer.alloc(idat.length + 12);
  chunk.writeUInt32BE(idat.length, 0); chunk.write("IDAT", 4, "latin1"); idat.copy(chunk, 8);
  const filtered = Buffer.concat([header, chunk, png.subarray(png.length - 12)]);
  assert.deepEqual(decodePng(filtered).pixels, pixels);
});
