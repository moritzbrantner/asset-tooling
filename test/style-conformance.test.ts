// Style conformance (#994, src/style-conformance.ts, scripts/style-conformance.ts): the colour, noise and surface
// measures, each criterion's score, the class and role rules of the Greyhaven thresholds, and one bundle end to end.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import {
  assetClass, chromaShareAbove, classParams, combine, GREYHAVEN_STYLE, hexRgb, materialRole, measureAlbedo, measureColours, oklch,
  roleParams, scoreLod, scoreNoise, scoreNormals, scorePalette, scoreTextures, scoreTriangles, uvTexelWeights,
} from "../src/style-conformance.ts";
import { ktx2Rgba } from "../scripts/alpha-coverage.ts";
import { scoreBundle } from "../scripts/style-conformance.ts";
import { cards, halfAlpha } from "./fixtures/alpha-coverage/cards.ts";

const colour = { hueMinChroma: 0.02, black: 0.15, white: 0.96 };
const albedo = { ...colour, masked: false, alphaCutoff: 0.5, factor: [1, 1, 1, 1], blurRadius: 1 };
function image(width: number, height: number, pixel: (x: number, y: number) => number[]) {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set(pixel(x, y), (y * width + x) * 4);
  return { width, height, rgba };
}

test("the guide's swatches read as their OKLCh lightness, chroma and hue", () => {
  const [l, c, h] = oklch(...hexRgb("#5f7640"));
  assert.ok(Math.abs(l - 0.534) < 0.002 && Math.abs(c - 0.083) < 0.002 && Math.abs(h - 127.8) < 0.5, `sap ${l} ${c} ${h}`);
  assert.ok(oklch(...hexRgb("#bebbb5"))[1] < 0.01, "warm stone is nearly neutral");
});

test("a flat albedo has no noise, a checkerboard has lightness noise, and the factor multiplies in linear", () => {
  const grey = measureAlbedo(image(8, 8, () => [128, 128, 128, 255]), albedo);
  assert.equal(grey.texels, 64);
  assert.equal(grey.lumaNoise, 0);
  assert.equal(chromaShareAbove(grey, 0.01), 0);
  const checker = measureAlbedo(image(8, 8, (x, y) => (x + y) % 2 ? [40, 40, 40, 255] : [200, 200, 200, 255]), albedo);
  assert.ok(checker.lumaNoise > 0.1, `checker speckle ${checker.lumaNoise}`);
  assert.ok(checker.chromaNoise < 1e-6, "but no chroma speckle");
  assert.ok(checker.detailShare > 0.75, `a checkerboard is nearly all fine detail (a 3 x 3 blur keeps a ninth of it) (${checker.detailShare})`);
  // Two large halves of the same contrast are shapes, not speckle.
  const halves = measureAlbedo(image(16, 16, (x) => x < 8 ? [40, 40, 40, 255] : [200, 200, 200, 255]), albedo);
  assert.ok(halves.detailShare < 0.3 && halves.contrast > 0.2, `halves: ${halves.detailShare}`);
  assert.equal(scoreNoise(halves, "stone", { ...roleParams("stone")!, lumaNoise: 1 }).score, 0);
  assert.match(scoreNoise(checker, "stone", { ...roleParams("stone")!, lumaNoise: 1 }).reason, /of the stone albedo.s contrast is fine detail/);
  // White times a linear factor of 0.5 is linear 0.5, sRGB about 0.735.
  const half = measureAlbedo(image(2, 2, () => [255, 255, 255, 255]), { ...albedo, factor: [0.5, 0.5, 0.5, 1] });
  assert.ok(Math.abs(half.meanRgb[0] - 0.7354) < 1e-3, `${half.meanRgb[0]}`);
});

test("surface weights confine the measure to the texels the mesh uses and carry vertex colour", () => {
  // One quad (area 2) mapped onto the left half of a 4 x 4 texture whose right half is pure red padding.
  const positions = [0, 0, 0, 2, 0, 0, 2, 1, 0, 0, 1, 0], uvs = [0, 0, 0.5, 0, 0.5, 1, 0, 1], indices = [0, 1, 2, 0, 2, 3];
  const { weights, tint } = uvTexelWeights(positions, uvs, indices, 4, 4, { values: new Array(4).fill([0.5, 1, 1, 1]).flat(), size: 4 });
  const sum = weights.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 2) < 1e-9, `all of the quad's area lands on texels (${sum})`);
  for (let y = 0; y < 4; y++) for (let x = 2; x < 4; x++) assert.equal(weights[y * 4 + x], 0, "nothing on the padding");
  const texture = image(4, 4, (x) => x < 2 ? [255, 255, 255, 255] : [255, 0, 0, 255]);
  const measure = measureAlbedo(texture, { ...albedo, weights, tint });
  assert.ok(Math.abs(measure.texels - 2) < 1e-9);
  assert.ok(Math.abs(measure.meanRgb[0] - 0.7354) < 1e-3 && measure.meanRgb[1] > 0.99, `red halved by the vertex colour: ${measure.meanRgb}`);
  // A triangle too small to cover a texel centre still counts at its centroid.
  const tiny = uvTexelWeights([0, 0, 0, 1, 0, 0, 0, 1, 0], [0.1, 0.1, 0.11, 0.1, 0.1, 0.11], null, 4, 4).weights;
  assert.equal(tiny[0], 0.5);
});

test("palette scores chroma, hue family, extremes and lightness by role", () => {
  const stone = roleParams("stone")!;
  const grey = measureColours([{ rgb: [0.25, 0.25, 0.24], weight: 1 }], colour);
  assert.equal(scorePalette(grey, "stone", stone).score, 0);
  const red = measureColours([{ rgb: [0.5, 0.05, 0.03], weight: 1 }], colour);
  const finding = scorePalette(red, "stone", stone);
  assert.equal(finding.score, 1);
  assert.match(finding.reason, /stone surface (above chroma|off the palette's hues)/);
  const white = measureColours([{ rgb: [1, 1, 1], weight: 1 }], colour);
  assert.match(scorePalette(white, "stone", stone).reason, /near-black or near-white/);
  assert.equal(roleParams("character"), null, "characters keep their own colour");
  // Creatures are judged on chroma and lightness only: a pink pig is not off-palette.
  const pig = measureColours([{ rgb: [0.62, 0.32, 0.33], weight: 1 }], colour);
  assert.equal(scorePalette(pig, "creature", roleParams("creature")!).score, 0);
});

test("noise, triangles, textures, levels and normal maps score against the thresholds", () => {
  const stone = roleParams("stone")!;
  const noisy = { ...measureColours([{ rgb: [0.2, 0.2, 0.2], weight: 1 }], colour), lumaNoise: stone.lumaNoise * 2 };
  assert.equal(scoreNoise(noisy, "stone", stone).score, 1);
  assert.equal(scoreTriangles(4000, "rock", classParams("rock")).score, 1);
  assert.equal(scoreTriangles(2000, "rock", classParams("rock")).score, 0);
  assert.equal(scoreTriangles(40000, "character", classParams("character")).score, 0, "characters' budget is set by the humanoid LOD review");
  const textures = scoreTextures([
    { name: "a", mediaType: "image/ktx2", width: 2048, height: 2048, normal: false },
    { name: "n", mediaType: "image/ktx2", width: 2048, height: 2048, normal: true },
    { name: "p", mediaType: "image/png", width: 100, height: 128, normal: false },
  ]);
  assert.equal(textures.score, 1);
  assert.match(textures.reason, /n 2048×2048 over 1024 px; p is image\/png, not KTX2/);
  const rock = classParams("rock");
  assert.match(scoreLod([{ variant: "default", triangles: 2000 }], null, rock).reason, /no LOD levels/);
  assert.equal(scoreLod([{ variant: "default", triangles: 200 }], null, rock).score, 0, "trivially small pieces need no chain");
  const halving = [{ variant: "default", triangles: 2000 }, { variant: "lod1", triangles: 1000 }, { variant: "lod2", triangles: 500 }, { variant: "lod3", triangles: 200 }];
  assert.equal(scoreLod(halving, { problems: [] }, rock).score, 0);
  assert.match(scoreLod(halving, null, rock).reason, /no declared lodChain/);
  const weak = scoreLod([{ variant: "default", triangles: 2000 }, { variant: "lod1", triangles: 1500 }], { problems: [] }, rock);
  assert.match(weak.reason, /1 of 3 mesh levels; lod1 keep/);
  assert.equal(scoreLod([{ variant: "default", triangles: 600 }, { variant: "lod1", triangles: 300 }], null, classParams("ground-cover")).reason, "no declared lodChain (tiers, switches)");
  const normals = scoreNormals([{ role: "stone", weight: 0.75, normal: false }, { role: "character", weight: 0.25, normal: false }], rock);
  assert.equal(normals.score, 0.75);
  const { score, reasons } = combine([textures, normals]);
  assert.equal(score, GREYHAVEN_STYLE.weights.textures + 0.75 * GREYHAVEN_STYLE.weights.normals);
  assert.equal(reasons[0]!.criterion, "textures");
});

test("classes and roles follow the threshold file's rules", () => {
  const none = { skinned: false, worn: false, animated: false, cutout: false };
  assert.equal(assetClass("greyhaven-nature", "greyhaven.nature.tree.broadleaf", none), "tree");
  assert.equal(assetClass("greyhaven-nature", "greyhaven.nature.rock.1", none), "rock");
  assert.equal(assetClass("greyhaven-masonry", "greyhaven-masonry.kit.boulder-1", none), "rock");
  assert.equal(assetClass("greyhaven-old-growth", "greyhaven-old-growth.kit.fern-polypody", none), "ground-cover");
  assert.equal(assetClass("fortress-kit", "fortress.kit.central-tower", none), "hero");
  assert.equal(assetClass("fortress-kit", "fortress.kit.curtain-wall", none), "modular");
  assert.equal(assetClass("settlement-props", "settlement.props.barrel", none), "small-prop");
  assert.equal(assetClass("some-kit", "beast", { ...none, skinned: true }), "creature");
  const prop = classParams("small-prop");
  assert.equal(materialRole(["outpost-clay"], "settlement.props.pottery", prop), "prop", "out-post is not a wooden post");
  assert.equal(materialRole(["outpost-timber"], "settlement.props.pottery", prop), "wood");
  assert.equal(materialRole(["outpost-dye"], "settlement.props.banner", prop), "accent");
  assert.equal(materialRole(["Greyhaven_Pines_Needles"], "greyhaven-pines.kit.needle-litter", classParams("ground-cover")), "ground", "dead litter on the needle atlas");
  assert.equal(materialRole(["climbing-stem"], "climbing.kit.vine-3m", classParams("modular")), "bark");
  assert.equal(materialRole(["Badger-fur"], "greyhaven.wild.badger", classParams("creature")), "creature", "a creature's parts are the animal");
});

test("a bundle scores end to end from its manifest, glTF and KTX2 texture", async () => {
  const half = await ktx2Rgba((await halfAlpha()).bytes, 8);
  assert.deepEqual([half.width, half.height, half.fullWidth], [half.level ? 8 : 16, half.level ? 8 : 16, 16]);
  const dir = await mkdtemp(path.join(tmpdir(), "style-conformance-"));
  try {
    const document = cards([[-1, 1], [0, 1]], await halfAlpha());
    document.getRoot().listMaterials()[0]!.setName("limestone-rock").setAlphaMode("OPAQUE");
    await mkdir(path.join(dir, "scenes/test.rock"), { recursive: true });
    await new NodeIO().registerExtensions(ALL_EXTENSIONS).write(path.join(dir, "scenes/test.rock/default.gltf"), document);
    await writeFile(path.join(dir, "manifest.json"), JSON.stringify({ assets: [{ key: "test.rock", variant: "default", path: "scenes/test.rock/default.gltf" }] }));
    const [entry, ...rest] = await scoreBundle(dir, "limestone-rocks", GREYHAVEN_STYLE);
    assert.equal(rest.length, 0);
    assert.equal(entry!.class, "rock");
    assert.equal(entry!.triangles, 4);
    assert.equal(entry!.materials[0]!.role, "stone");
    assert.ok(entry!.materials[0]!.measure, "the KTX2 albedo was measured");
    assert.equal(entry!.criteria.lod.score, 0, "four triangles need no levels");
    assert.equal(entry!.criteria.normals.score, 1, "a rock without a normal map");
    assert.equal(entry!.criteria.textures.score, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
