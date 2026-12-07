import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolveAssetObject } from "../src/asset-store.js";
import { parseRgba8Image } from "../src/image-rgba8.js";
import { generateMaterial, normalizeMaterialPreset } from "../src/procedural-materials.js";
import { shippedMaterialPreset } from "../src/procedural-material-assets.js";
import {
  MATERIAL_APPEARANCE_PRESETS, executeMaterialAppearanceFamily, normalizeMaterialAppearanceFamily,
} from "../src/material-appearances.js";

const base = normalizeMaterialPreset({ ...MATERIAL_APPEARANCE_PRESETS.soilMoisture.base, size: 128 });
const family = { schemaVersion: 1, id: "fixture.soil", base, states: [
  { id: "wet", params: { colour: "#5a3c22", moisture: .9 } },
  { id: "dry", params: { moisture: 0, roughness: .95 } },
] };

async function workspace(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(tmpdir(), "material-appearance-"));
  try { await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}
const pixels = async (root: string, ref: Parameters<typeof resolveAssetObject>[1]) => parseRgba8Image(await resolveAssetObject(root, ref)).pixels;

test("states share the base's height and normal and change only their own colour and roughness", { timeout: 60000 }, () => workspace(async (root) => {
  const result = await executeMaterialAppearanceFamily(root, family);
  assert.deepEqual(result.states.map((s) => s.id), ["dry", "wet"], "states are ordered by id");
  assert.deepEqual(result.invariants, { shared: ["height", "normal"], varying: ["color", "roughness"] });
  const maps = generateMaterial(base);
  assert.deepEqual(await pixels(root, result.shared.height), Buffer.from(maps.height));
  assert.deepEqual(await pixels(root, result.shared.normal), Buffer.from(maps.normal));
  assert.equal(result.shared.normal.metadata.normalYAxis, "positive");
  for (const state of result.states) {
    const own = generateMaterial(normalizeMaterialPreset({ ...base, params: { ...base.params, ...family.states.find((s) => s.id === state.id)!.params } }));
    assert.deepEqual(await pixels(root, state.outputs.color), Buffer.from(own.baseColor), state.id);
    assert.deepEqual(await pixels(root, state.outputs.roughness), Buffer.from(own.roughness), state.id);
  }
  // Wet soil is darker and glossier than dry soil.
  const mean = (p: Uint8Array) => p.reduce((sum, v, i) => (i % 4 === 3 ? sum : sum + v), 0) / (p.length * .75);
  const [dry, wet] = result.states;
  assert.ok(mean(await pixels(root, wet!.outputs.color)) < mean(await pixels(root, dry!.outputs.color)));
  assert.ok(mean(await pixels(root, wet!.outputs.roughness)) < mean(await pixels(root, dry!.outputs.roughness)));
}));

test("a rebuild, a cold rebuild and a single state reproduce the family", { timeout: 60000 }, () => workspace(async (root) => {
  const result = await executeMaterialAppearanceFamily(root, family);
  assert.deepEqual(await executeMaterialAppearanceFamily(root, { ...family, states: [...family.states].reverse() }), result, "declaration order does not matter");
  await workspace(async (cold) => assert.deepEqual(await executeMaterialAppearanceFamily(cold, family), result));
  const single = await executeMaterialAppearanceFamily(root, family, { states: ["wet"] });
  assert.deepEqual(single.states, [result.states[1]]);
  assert.deepEqual(single.shared, result.shared);
}));

test("a state may not change the relief, and invalid families fail before anything is stored", () => workspace(async (root) => {
  assert.throws(() => normalizeMaterialAppearanceFamily({ ...family, states: [{ id: "deep", params: { normalStrength: 2 } }] }), /may change only/);
  assert.throws(() => normalizeMaterialAppearanceFamily({ ...family, states: [{ id: "dry", params: {} }, { id: "dry", params: {} }] }), /duplicate/);
  assert.throws(() => normalizeMaterialAppearanceFamily({ ...family, states: [{ id: "x", params: { roughness: 2 } }] }), /Roughness/);
  assert.throws(() => normalizeMaterialAppearanceFamily({ ...family, states: [] }), /1\.\.8 states/);
  await assert.rejects(executeMaterialAppearanceFamily(root, family, { states: ["missing"] }), /unknown material appearance state/);
  await assert.rejects(executeMaterialAppearanceFamily(root, { ...family, id: "Bad Id" }), /portable lowercase token/);
  assert.deepEqual(await readdir(root), []);
  const aborted = new AbortController(); aborted.abort();
  await assert.rejects(executeMaterialAppearanceFamily(root, family, { signal: aborted.signal }));
}));

test("the soil moisture family's base is the shipped fine soil preset", async () => {
  assert.deepEqual(MATERIAL_APPEARANCE_PRESETS.soilMoisture.base, await shippedMaterialPreset("ground.soil.fine"));
  assert.ok(Object.isFrozen(MATERIAL_APPEARANCE_PRESETS.soilMoisture.states[0]));
  assert.ok((await readFile(path.join(import.meta.dirname, "..", "docs", "material-appearances.md"), "utf8")).includes("executeMaterialAppearanceFamily"));
});
