// The original puzzle tile set (part of #135, docs/puzzle-tiles.md): editable composed SVGs derive to PNGs at every size,
// base tiles cover their cell, overlays stay transparent around their mark without colour fringes, tiles of one game
// differ in greyscale, and the PNGs package as a verified static-glb-png-v1 tar that replays to the same bytes.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../src/asset-bundle-pack.js";
import { readAssetBundleAsset, verifyAssetBundle } from "../src/asset-bundle.js";
import { sha256Bytes } from "../src/hash.js";
import { diagnoseSvgForRasterization } from "../src/vector-rasterize-operations.js";
import { PUZZLE_TILE_SIZES, PUZZLE_TILES } from "../src/puzzle-tiles.ts";
import { PUZZLE_TILES_DESCRIPTOR_SCHEMA, PUZZLE_TILES_RELEASE, buildPuzzleTiles, puzzleTileVariant } from "../scripts/build-puzzle-tiles.ts";
import { decodePng } from "../src/lod-bake.ts";
import { conforms } from "./effect-flipbook-helpers.ts";

const schemaUrl = new URL("../schemas/puzzle-tiles-descriptor-v1.schema.json", import.meta.url);

test("puzzle tiles build, package, differ without colour and replay to the same tar", { timeout: 180_000 }, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "puzzle-tiles-"));
  const replayDir = await mkdtemp(path.join(os.tmpdir(), "puzzle-tiles-replay-"));
  try {
    const built = await buildPuzzleTiles({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef);
    const expected = PUZZLE_TILES.flatMap((tile) => PUZZLE_TILE_SIZES.map((size) => `${tile.key}/${puzzleTileVariant(size)}`));
    assert.deepEqual(manifest.assets.map((entry) => `${entry.key}/${entry.variant}`).sort(), [...expected].sort());

    const d = JSON.parse(await readFile(built.descriptorPath, "utf8"));
    const schema = JSON.parse(await readFile(schemaUrl, "utf8"));
    assert.equal(d.schema, PUZZLE_TILES_DESCRIPTOR_SCHEMA);
    assert.deepEqual(conforms(schema, d, schema), []);
    assert.equal(d.tiles.length, PUZZLE_TILES.length);

    // Greyscale 32 px masks per tile, to compare tiles of one game without colour.
    const grey = new Map<string, Float64Array>();
    for (const tile of d.tiles) {
      const svg = await readFile(path.join(outDir, tile.svg.file));
      assert.equal(sha256Bytes(svg), tile.svg.sha256, `${tile.key} SVG matches its pin`);
      assert.deepEqual(diagnoseSvgForRasterization(svg).diagnostics, [], `${tile.key} SVG stays in the editable subset`);
      for (const png of tile.png) {
        const bytes = await readAssetBundleAsset(built.bundleDir, manifest, tile.key, png.variant);
        assert.equal(sha256Bytes(bytes), png.sha256);
        const { width, height, pixels } = decodePng(bytes);
        assert.deepEqual([width, height], [png.size, png.size]);
        let opaque = 0;
        for (let i = 0; i < width * height; i += 1) {
          const a = pixels[i * 4 + 3]!;
          if (a === 255) opaque += 1;
          if (a === 0) assert.deepEqual([...pixels.subarray(i * 4, i * 4 + 3)], [0, 0, 0], `${tile.key} ${png.variant} transparent texel ${i} has no fringe colour`);
        }
        if (tile.layer === "base") assert.equal(opaque, width * height, `${tile.key} ${png.variant} covers its whole cell`);
        else {
          for (const corner of [0, width - 1, width * (height - 1), width * height - 1]) assert.equal(pixels[corner * 4 + 3], 0, `${tile.key} overlay corner is transparent`);
          assert.ok(opaque > width * height * 0.1, `${tile.key} ${png.variant} has a visible mark`);
        }
        if (png.size === 32) {
          const values = new Float64Array(width * height);
          for (let i = 0; i < values.length; i += 1) {
            const [r, g, b, a] = pixels.subarray(i * 4, i * 4 + 4);
            values[i] = ((0.2126 * r! + 0.7152 * g! + 0.0722 * b!) * a!) / 255 / 255;
          }
          grey.set(tile.key, values);
        }
      }
    }
    for (const [i, a] of PUZZLE_TILES.entries()) for (const b of PUZZLE_TILES.slice(i + 1)) {
      if (a.game !== b.game || a.layer !== b.layer) continue;
      const ga = grey.get(a.key)!, gb = grey.get(b.key)!;
      const difference = ga.reduce((sum, value, k) => sum + Math.abs(value - gb[k]!), 0) / ga.length;
      assert.ok(difference > 0.05, `${a.key} and ${b.key} differ in greyscale (mean ${difference.toFixed(3)})`);
    }
    assert.equal(built.lineage.release, PUZZLE_TILES_RELEASE);
    assert.ok(built.tarByteLength < 256 * 1024, `the whole release stays small (${built.tarByteLength} bytes)`);

    const replay = await buildPuzzleTiles({ outDir: replayDir });
    assert.equal(replay.tarSha256, built.tarSha256, "an independent rebuild packs the same tar");
  } finally {
    await rm(outDir, { recursive: true, force: true });
    await rm(replayDir, { recursive: true, force: true });
  }
});
