// #955: procedural materials as asset objects, the scalar colour ramp's new home, and the controls the retired
// surface-texture presets had (direction, rows, fibres, lean), now procedural-materials presets.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { assetObjectPortablePath, resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { createAssetRef } from "../src/operations.js";
import { encodeRgba8Image, parseRgba8Image, RGBA8_IMAGE_MEDIA_TYPE } from "../src/image-rgba8.js";
import { SCALAR_COLOR_RAMP_OPERATION, createScalarColorRampOperationBuildIdentity, executeScalarColorRampOperation } from "../src/image-color-ramp-operations.js";
import { generateMaterial, normalizeMaterialPreset, type MaterialPreset } from "../src/procedural-materials.js";
import { shippedMaterialPreset, storeProceduralMaterial } from "../src/procedural-material-assets.js";

async function withRoot(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(os.tmpdir(), "procedural-material-assets-"));
  try { await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}
const image = async (root: string, asset: unknown) => parseRgba8Image(await resolveAssetObject(root, createAssetRef(asset)));

test("a stored material's channels are its maps, with their sampling semantics, and replay to the same refs", () => withRoot(async (root) => {
  const preset = normalizeMaterialPreset({ ...await shippedMaterialPreset("ground.soil.tilled.deep"), size: 128 });
  const stored = await storeProceduralMaterial(root, preset), maps = generateMaterial(preset);
  assert.deepEqual(Object.keys(stored.outputs), ["color", "height", "normal", "roughness"]);
  for (const [channel, map] of [["color", maps.baseColor], ["height", maps.height], ["normal", maps.normal], ["roughness", maps.roughness]] as const) {
    const decoded = await image(root, stored.outputs[channel]);
    assert.deepEqual([decoded.width, decoded.height], [128, 128]);
    assert.deepEqual(decoded.pixels, Buffer.from(map), channel);
    assert.equal(stored.outputs[channel]!.metadata.presetSha256, stored.presetSha256);
  }
  assert.deepEqual(
    Object.fromEntries(Object.entries(stored.outputs).map(([c, ref]) => [c, [ref!.metadata.field, ref!.metadata.sampling, ref!.metadata.channelColorSpace]])),
    { color: ["base-color", "color", "srgb"], height: ["height", "data", "linear"], normal: ["normal", "data", "linear"], roughness: ["roughness", "data", "linear"] },
  );
  assert.equal(stored.outputs.normal!.metadata.normalYAxis, "positive");
  assert.deepEqual(await storeProceduralMaterial(root, preset), stored);
  await withRoot(async (cold) => assert.deepEqual(await storeProceduralMaterial(cold, preset), stored));
  const colourOnly = await storeProceduralMaterial(root, preset, { channels: ["color"] });
  assert.deepEqual(colourOnly.outputs, { color: stored.outputs.color });
  // A colour edit changes only the colour.
  const recoloured = await storeProceduralMaterial(root, { ...preset, params: { ...preset.params, colour: "#806040" } });
  assert.notEqual(recoloured.outputs.color!.sha256, stored.outputs.color!.sha256);
  for (const channel of ["height", "normal", "roughness"] as const) assert.equal(recoloured.outputs[channel]!.sha256, stored.outputs[channel]!.sha256);
  await assert.rejects(storeProceduralMaterial(root, preset, { channels: [] }), /non-empty/);
  await assert.rejects(storeProceduralMaterial("relative", preset), /absolute/);
  await assert.rejects(shippedMaterialPreset("soil-fine"), /no shipped procedural material preset/);
}));

test("the scalar colour ramp keeps its contract with the image filters", () => withRoot(async (root) => {
  const source = (await storeAssetObject(root, {
    kind: "image", mediaType: RGBA8_IMAGE_MEDIA_TYPE,
    bytes: encodeRgba8Image({ width: 3, height: 1, pixels: Buffer.from([0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255]) }),
  })).asset;
  const invocation = { inputs: { source }, parameters: { low: [10, 20, 30], high: [110, 220, 230] } };
  const result = await executeScalarColorRampOperation(root, invocation);
  assert.deepEqual([SCALAR_COLOR_RAMP_OPERATION.id, SCALAR_COLOR_RAMP_OPERATION.version], ["image.scalar.color-ramp", "1"]);
  assert.deepEqual((await image(root, result.outputs.output)).pixels, Buffer.from([10, 20, 30, 255, 60, 120, 130, 255, 110, 220, 230, 255]));
  for (const pixels of [Buffer.from([0, 1, 0, 255]), Buffer.from([0, 0, 0, 0])]) {
    const bad = (await storeAssetObject(root, { kind: "image", mediaType: RGBA8_IMAGE_MEDIA_TYPE, bytes: encodeRgba8Image({ width: 1, height: 1, pixels }) })).asset;
    await assert.rejects(() => executeScalarColorRampOperation(root, { inputs: { source: bad }, parameters: { low: [0, 0, 0], high: [255, 255, 255] } }), /opaque grayscale/);
  }
  await writeFile(path.join(root, assetObjectPortablePath(source)), "corrupt");
  await assert.rejects(() => createScalarColorRampOperationBuildIdentity(root, invocation), /mismatch/);
}));

/** How much a map's grey level varies along x within rows, over how much it varies along y within columns. */
function anisotropy(preset: MaterialPreset, map: "height" | "baseColor" = "height"): number {
  const p = generateMaterial(normalizeMaterialPreset(preset))[map], s = preset.size;
  let alongX = 0, alongY = 0;
  for (let y = 0; y < s; y += 1) for (let x = 0; x < s; x += 1) {
    const v = p[(y * s + x) * 4]!;
    alongX += Math.abs(v - p[(y * s + (x + 1) % s) * 4]!);
    alongY += Math.abs(v - p[(((y + 1) % s) * s + x) * 4]!);
  }
  return alongX / alongY;
}

test("the surface presets' directions survive the move: rows, crosswise rows, grain, bark and fibres", async () => {
  const at = async (id: string) => normalizeMaterialPreset({ ...await shippedMaterialPreset(id), size: 128 });
  // Ploughed rows run down the tile (they change along x); the crosswise preset turns them a quarter.
  assert.ok(anisotropy(await at("ground.soil.tilled.deep")) > 1.5);
  assert.ok(anisotropy(await at("ground.soil.tilled.crosswise")) < 1 / 1.5);
  assert.ok(anisotropy(await at("ground.soil.raked")) < 1 / 1.2);
  // Long grain runs down the tile, the cross-grain preset across it; bark ridges run down the trunk.
  assert.ok(anisotropy(await at("wood.grain.long"), "baseColor") > 1.5);
  assert.ok(anisotropy(await at("wood.grain.cross"), "baseColor") < 1 / 1.5);
  assert.ok(anisotropy(await at("wood.bark.ridged")) > 1.2);
  // Paper fibres lie along u; fine paper has none to speak of.
  assert.ok(anisotropy(await at("paper.fibres")) < anisotropy(await at("paper.fine")));
});

test("every retired surface preset has a procedural-materials successor", async () => {
  const ids = (await readdir(path.join(import.meta.dirname, "..", "examples", "procedural-materials", "presets"))).map((f) => f.replace(/\.json$/, ""));
  for (const id of [
    "ground.soil.fine", "ground.soil.coarse", "ground.soil.raked", "ground.soil.tilled.shallow", "ground.soil.tilled.deep", "ground.soil.tilled.crosswise",
    "stone.rock.smooth", "stone.rock.grainy", "stone.slate.layered", "wood.grain.long", "wood.grain.short", "wood.grain.cross",
    "paper.fine", "paper.coarse", "paper.fibres", "wood.bark.ridged", "wood.bark.deep", "wood.bark.fine",
    "ground.grass.short", "ground.grass.dense", "ground.grass.windswept", "ground.sand.fine", "ground.sand.rippled.fine", "ground.sand.coarse",
  ]) assert.ok(ids.includes(id), id);
});
