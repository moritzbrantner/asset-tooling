import { test } from "bun:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolveAssetObject } from "../src/asset-store.js";
import { sha256Bytes } from "../src/hash.js";
import { encodeRgba8Image, parseRgba8Image } from "../src/image-rgba8.js";
import {
  DECAL_GUIDE_POLYLINE_SCHEMA, buildGuidedDecal, guidedDecalLineage, loadGuidedDecalGuides, normalizeGuidedDecalRecipe,
} from "../src/guided-decal-recipes.js";

async function workspace(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(tmpdir(), "guided-decal-"));
  try { await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}
const maskBytes = (width: number, height: number, values: number[]) =>
  encodeRgba8Image({ width, height, pixels: Buffer.from(values.flatMap((v) => [v, v, v, 255])) });
const polylineBytes = (points: unknown[], extra: Record<string, unknown> = {}) =>
  new TextEncoder().encode(JSON.stringify({ schema: DECAL_GUIDE_POLYLINE_SCHEMA, space: "decal-pixels", units: "px", points, ...extra }));
const noise = (width: number, height: number) =>
  ({ operation: "image.procedural.texture.tileable-noise", parameters: { seed: "7", width, height, gridX: 1, gridY: 1, mode: "grayscale" } });

function maskRecipe(width: number, height: number, bytes: Uint8Array, steps: unknown[] = [], file = "guides/shape.rgba8.json") {
  return {
    schema: "guided-decal-recipe-v1", id: "test-mask", width, height, fill: [noise(width, height)],
    guides: { shape: { kind: "mask", space: "decal-pixels", file, sha256: sha256Bytes(bytes), bytes: bytes.byteLength, width, height } },
    shape: { guide: "shape", steps },
  };
}
function lineRecipe(width: number, height: number, bytes: Uint8Array, strokeWidth: number, steps: unknown[] = []) {
  return {
    schema: "guided-decal-recipe-v1", id: "test-line", width, height, fill: [noise(width, height)],
    guides: { stroke: { kind: "polyline", space: "decal-pixels", file: "guides/stroke.json", sha256: sha256Bytes(bytes), bytes: bytes.byteLength } },
    shape: { guide: "stroke", strokeWidth, steps },
  };
}
const reader = (files: Record<string, Uint8Array>) => (file: string) => files[file];
async function decalOf(root: string, recipe: unknown, files: Record<string, Uint8Array>) {
  const build = await buildGuidedDecal(root, recipe, loadGuidedDecalGuides(recipe, reader(files)));
  return { build, decal: parseRgba8Image(await resolveAssetObject(root, build.decal)), fill: parseRgba8Image(await resolveAssetObject(root, build.fill)) };
}
const alpha = (image: { pixels: Uint8Array }, i: number) => image.pixels[i * 4 + 3]!;

test("zero and full masks give a transparent decal and the untouched fill", async () => {
  await workspace(async (root) => {
    const zero = maskBytes(4, 3, Array(12).fill(0)), full = maskBytes(4, 3, Array(12).fill(255));
    const a = await decalOf(root, maskRecipe(4, 3, zero), { "guides/shape.rgba8.json": zero });
    for (let i = 0; i < 12; i += 1) assert.equal(alpha(a.decal, i), 0);
    assert.deepEqual(a.build.observations, { width: 4, height: 3, zeroMask: 12, fullMask: 0, partialMask: 0 });
    const b = await decalOf(root, maskRecipe(4, 3, full), { "guides/shape.rgba8.json": full });
    assert.deepEqual(Buffer.from(b.decal.pixels), Buffer.from(b.fill.pixels));
  });
});

test("one marked pixel on an odd, non-square guide keeps its row and column, also through a flip", async () => {
  await workspace(async (root) => {
    const values = Array(15).fill(0); values[1 * 3 + 2] = 255; values[4 * 3 + 0] = 128; // 3 wide, 5 high
    const bytes = maskBytes(3, 5, values), files = { "guides/shape.rgba8.json": bytes };
    const plain = await decalOf(root, maskRecipe(3, 5, bytes), files);
    for (let i = 0; i < 15; i += 1) {
      const expected = i === 5 ? 255 : i === 12 ? 128 : 0;
      assert.equal(alpha(plain.decal, i), expected, `pixel ${i}`);
    }
    const flipped = await decalOf(root, maskRecipe(3, 5, bytes, [{ operation: "image.flip", parameters: { axis: "horizontal" } }]), files);
    for (let i = 0; i < 15; i += 1) {
      const expected = i === 3 ? 255 : i === 14 ? 128 : 0;
      assert.equal(alpha(flipped.decal, i), expected, `flipped pixel ${i}`);
    }
  });
});

test("a polyline stroke covers its segment and endpoints and nothing beyond its half-width", async () => {
  await workspace(async (root) => {
    const bytes = polylineBytes([[4, 8.5], [20, 8.5]]), files = { "guides/stroke.json": bytes };
    const { decal, build } = await decalOf(root, lineRecipe(25, 17, bytes, 5), files);
    assert.deepEqual(build.steps.map((s) => s.build.operation.id),
      ["image.procedural.texture.tileable-noise", "image.vector.rasterize", "image.channel.extract", "image.mask.apply"]);
    for (let y = 0; y < 17; y += 1) for (let x = 0; x < 25; x += 1) {
      const cx = x + 0.5, cy = y + 0.5, dx = Math.max(4 - cx, 0, cx - 20), distance = Math.hypot(dx, cy - 8.5), a = alpha(decal, y * 25 + x);
      if (distance <= 1.5) assert.equal(a, 255, `inside (${x}, ${y})`);
      if (distance >= 3.5) assert.equal(a, 0, `outside (${x}, ${y})`);
    }
  });
});

test("an inverted polyline is a path exclusion: no fill survives inside the stroke", async () => {
  await workspace(async (root) => {
    const bytes = polylineBytes([[0, 0], [31, 23], [31, 0]]), files = { "guides/stroke.json": bytes };
    const invert = { operation: "image.convolve", parameters: { width: 1, height: 1, weights: [-1], divisor: 1, bias: 255, alphaMode: "preserve" } };
    const { decal } = await decalOf(root, lineRecipe(32, 24, bytes, 4, [invert]), files);
    const segments: [number, number, number, number][] = [[0, 0, 31, 23], [31, 23, 31, 0]];
    let inside = 0, kept = 0;
    for (let y = 0; y < 24; y += 1) for (let x = 0; x < 32; x += 1) {
      const px = x + 0.5, py = y + 0.5;
      const distance = Math.min(...segments.map(([ax, ay, bx, by]) => {
        const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
        return Math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay));
      }));
      if (distance <= 1) { inside += 1; assert.equal(alpha(decal, y * 32 + x), 0, `excluded (${x}, ${y})`); }
      if (distance >= 3 && alpha(decal, y * 32 + x) === 255) kept += 1;
    }
    assert.ok(inside > 40 && kept > 400, `inside ${inside}, kept ${kept}`);
  });
});

test("a fresh store replays the same bytes, guides stay unchanged and a moved guide file keeps every identity", async () => {
  const bytes = polylineBytes([[2, 2], [14, 10]]), snapshot = Buffer.from(bytes);
  const recipe = lineRecipe(16, 12, bytes, 3, [{ operation: "image.blur", parameters: { radius: 1 } }]);
  const moved = { ...recipe, guides: { stroke: { ...recipe.guides.stroke, file: "elsewhere/path.json" } } };
  const runs: string[] = [];
  for (const [r, files] of [[recipe, { "guides/stroke.json": bytes }], [recipe, { "guides/stroke.json": bytes }], [moved, { "elsewhere/path.json": bytes }]] as const) {
    await workspace(async (root) => {
      const build = await buildGuidedDecal(root, r, loadGuidedDecalGuides(r, reader(files)));
      runs.push(`${build.decal.sha256} ${sha256Bytes(guidedDecalLineage(build))}`);
    });
  }
  assert.equal(new Set(runs).size, 1);
  assert.deepEqual(Buffer.from(bytes), snapshot);
});

test("bad recipes and guides fail before any output is written", async () => {
  const mask = maskBytes(3, 2, [0, 255, 0, 0, 0, 0]), files = { "guides/shape.rgba8.json": mask };
  const good = maskRecipe(3, 2, mask);
  const rejects = (recipe: unknown, f: Record<string, Uint8Array>, pattern: RegExp) =>
    assert.throws(() => loadGuidedDecalGuides(recipe, reader(f)), pattern);
  rejects({ ...good, guides: { shape: { ...good.guides.shape, file: "../shape.json" } } }, files, /portable relative path/);
  rejects({ ...good, guides: { shape: { ...good.guides.shape, file: "/abs/shape.json" } } }, files, /portable relative path/);
  rejects({ ...good, guides: { shape: { ...good.guides.shape, sha256: "0".repeat(64) } } }, files, /sha256/);
  rejects({ ...good, guides: { shape: { ...good.guides.shape, bytes: mask.byteLength + 1 } } }, files, /declared/);
  rejects({ ...good, guides: { shape: { ...good.guides.shape, space: "material-tile" } } }, files, /decal-pixels/);
  rejects({ ...good, guides: { shape: { ...good.guides.shape, width: 2 } } }, files, /never stretched/);
  rejects(good, {}, /missing/);
  const colour = encodeRgba8Image({ width: 3, height: 2, pixels: Buffer.from(Array(6).fill([10, 20, 30, 255]).flat()) });
  rejects(maskRecipe(3, 2, colour), { "guides/shape.rgba8.json": colour }, /opaque grayscale/);
  const translucent = encodeRgba8Image({ width: 3, height: 2, pixels: Buffer.from(Array(6).fill([9, 9, 9, 128]).flat()) });
  rejects(maskRecipe(3, 2, translucent), { "guides/shape.rgba8.json": translucent }, /opaque grayscale/);
  rejects({ ...good, shape: { guide: "other", steps: [] } }, files, /declared guide/);
  rejects({ ...good, guides: { ...good.guides, spare: good.guides.shape } }, files, /unused guide/);
  rejects({ ...good, shape: { guide: "shape", strokeWidth: 3, steps: [] } }, files, /polyline guides only/);
  rejects({ ...good, shape: { guide: "shape", steps: [{ operation: "image.rotate", parameters: { quarterTurns: 1 } }] } }, files, /must be one of/);
  rejects({ ...good, fill: [{ operation: "image.blur", parameters: { radius: 1 } }] }, files, /must be one of/);
  rejects({ ...good, fill: [noise(4, 2)] }, files, /must equal the decal width/);
  rejects({ ...good, extra: 1 }, files, /unknown field 'extra'/);
  rejects({ ...good, width: 0 }, files, /width must be an integer/);
  rejects({ ...good, width: 4096, height: 2 }, files, /width must be an integer/);
  const line = (points: unknown[], extra?: Record<string, unknown>, strokeWidth = 2) => {
    const bytes = polylineBytes(points, extra);
    return [lineRecipe(8, 6, bytes, strokeWidth), { "guides/stroke.json": bytes }] as const;
  };
  rejects(...line([[1, 1], [1, 1]]), /repeats/);
  rejects(...line([[1, 1]]), /2\.\.256 points/);
  rejects(...line(Array.from({ length: 257 }, (_, i) => [i % 8, (i % 2) * 3])), /2\.\.256 points/);
  rejects(...line([[1, 1], [9, 1]]), /outside/);
  rejects(...line([[-0.5, 1], [3, 1]]), /outside/);
  rejects(...line([[1, 1], [Number.NaN, 2]]), /finite/);
  rejects(...line([[1, 1], [3, 1]], { units: "m" }), /units must be px/);
  rejects(...line([[1, 1], [3, 1]], { space: "terrain-world-xz" }), /space must be decal-pixels/);
  rejects(...line([[1, 1], [3, 1]], {}, 0), /strokeWidth/);
  await workspace(async (root) => {
    await assert.rejects(buildGuidedDecal(root, good, {}), /was not loaded/);
    const other = maskBytes(3, 2, [255, 0, 0, 0, 0, 0]);
    await assert.rejects(buildGuidedDecal(root, good, { shape: { kind: "mask", sha256: sha256Bytes(other), bytes: other } }), /was not loaded/);
  });
});

test("normalization keeps an executable recipe as declared", () => {
  const mask = maskBytes(2, 2, [0, 255, 255, 0]);
  const recipe = maskRecipe(2, 2, mask, [{ operation: "image.threshold", parameters: { threshold: 128 } }]);
  const normalized = normalizeGuidedDecalRecipe(recipe);
  assert.deepEqual(normalized.shape.steps, recipe.shape.steps);
  assert.equal(normalized.guides.shape!.kind, "mask");
});
