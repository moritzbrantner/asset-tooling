/**
 * Builds the 2×2 patch grid of a terrain recipe with its grass/dirt/rock material weights (#881).
 * Usage: bun examples/terrain-patches/build-materials.ts [outDir] [workbench-export.json | recipe.json [materials.json]]
 *
 * Without inputs it builds recipe-road-settlement.json with materials.json: the hillside with a saved road and
 * settlement guide. A terrain workbench export (`terrain-workbench-export-v1`) carries the recipe, the transitions and
 * the guide bytes in one file. Each patch gets the terrain component files and `materials.png` (R grass, G dirt, B rock).
 * The build checks that both generation orders give the same bytes, that shared edges have identical weights and that
 * every fully painted road or settlement sample is all dirt. See docs/terrain-patches.md#material-transitions.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson } from "../../src/canonical.js";
import { sha256Bytes } from "../../src/hash.js";
import { presetLibrary } from "../../src/procedural-material-presets.js";
import {
  encodeTerrainMaterialPng, normalizeTerrainMaterialRecipe, resolveTerrainMaterials, terrainMaterialComponentKey, terrainMaterialCoverage,
  terrainMaterialWeights, TERRAIN_MATERIAL_SLOTS,
} from "../../src/terrain-material-transitions.js";
import { buildTerrainPatchFiles, decodeGrayPng, loadTerrainPatchGuides, normalizeTerrainPatchRecipe, type Vec2 } from "../../src/terrain-patch-recipes.js";
import { readTerrainWorkbenchExport, TERRAIN_WORKBENCH_EXPORT_SCHEMA } from "../../src/terrain-workbench-export.js";
import { writeIfChanged } from "../reconcile-file.js";

const directory = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(process.argv[2] ?? path.join(directory, "../../.artifacts/terrain-materials"));
const inputPath = path.resolve(process.argv[3] ?? path.join(directory, "recipe-road-settlement.json"));
const input = JSON.parse(await readFile(inputPath, "utf8"));

let source: ReturnType<typeof readTerrainWorkbenchExport>;
if (input?.schema === TERRAIN_WORKBENCH_EXPORT_SCHEMA) source = readTerrainWorkbenchExport(input);
else {
  // Guides resolve against the recipe's own directory; the transitions default to materials.json beside it.
  const recipe = normalizeTerrainPatchRecipe(input), read = (file: string) => { try { return readFileSync(path.join(path.dirname(inputPath), file)); } catch { return undefined; } };
  const materialsPath = path.resolve(process.argv[4] ?? path.join(path.dirname(inputPath), "materials.json"));
  source = { recipe, materials: normalizeTerrainMaterialRecipe(JSON.parse(await readFile(materialsPath, "utf8")), recipe), guides: loadTerrainPatchGuides(recipe, read), files: {} };
}
const { recipe, materials, guides } = source;

// The materials are Material Studio's shipped presets; a stale pin fails here.
const presetDir = path.join(directory, "../procedural-materials/presets");
const documents = await Promise.all((await readdir(presetDir)).filter((f) => f.endsWith(".json")).sort().map(async (f) => JSON.parse(await readFile(path.join(presetDir, f), "utf8"))));
const presets = resolveTerrainMaterials(materials, presetLibrary(documents));

const grid: Vec2[] = [[-1, -1], [0, -1], [-1, 0], [0, 0]];
const [w, d] = recipe.samples;
async function buildPatch(patch: Vec2) {
  const build = await buildTerrainPatchFiles(recipe, patch, { guides });
  const slope = decodeGrayPng(build.files["slope.png"]!, w, d, 8) as Uint8Array;
  const paint = Object.fromEntries(Object.keys(recipe.paint).map((name) => [name, decodeGrayPng(build.files[`paint-${name}.png`]!, w, d, 8) as Uint8Array]));
  const firstSample: Vec2 = [patch[0] * (w - 1), patch[1] * (d - 1)];
  const weights = terrainMaterialWeights(recipe, materials, { firstSample, width: w, depth: d, slope, paint });
  const files: Record<string, Uint8Array> = { ...build.files, "materials.png": encodeTerrainMaterialPng(w, d, weights) };
  return { patch, build, paint, weights, files };
}

const forward = await Promise.all(grid.map(buildPatch));
const backward = (await Promise.all([...grid].reverse().map(buildPatch))).reverse();
forward.forEach((f, i) => { for (const name of Object.keys(f.files)) assert.deepEqual(f.files[name], backward[i]!.files[name], `${grid[i]} ${name}`); });

// Shared edges carry identical weights; authored dirt constraints hold wherever their mask is full.
const at = (x: number, z: number) => forward.find((f) => f.patch[0] === x && f.patch[1] === z);
let seams = 0, constrained = 0;
for (const f of forward) {
  const east = at(f.patch[0] + 1, f.patch[1]), south = at(f.patch[0], f.patch[1] + 1);
  for (let j = 0; east && j < d; j += 1) assert.deepEqual(f.weights.subarray((j * w + w - 1) * 4, (j * w + w) * 4), east.weights.subarray(j * w * 4, (j * w + 1) * 4));
  for (let i = 0; south && i < w; i += 1) assert.deepEqual(f.weights.subarray(((d - 1) * w + i) * 4, ((d - 1) * w + i + 1) * 4), south.weights.subarray(i * 4, (i + 1) * 4));
  seams += (east ? 1 : 0) + (south ? 1 : 0);
  for (let k = 0; k < w * d; k += 1) {
    if (materials.dirt.paint.some((name) => f.paint[name]![k] === 255)) {
      assert.deepEqual([...f.weights.subarray(k * 4, k * 4 + 3)], [0, 255, 0], `${f.patch} sample ${k} is authored dirt`);
      constrained += 1;
    }
  }
}

const coverage = terrainMaterialCoverage(forward.map((f) => f.weights));
const manifest = {
  schema: "terrain-materials-v1", recipe: sha256Bytes(canonicalJson(recipe)), materials: sha256Bytes(canonicalJson(materials)),
  presets: Object.fromEntries(TERRAIN_MATERIAL_SLOTS.map((slot) => [slot, { ...materials.materials[slot], label: presets[slot].label, metresPerTile: presets[slot].metresPerTile }])),
  ...(recipe.guides ? { guides: Object.fromEntries(Object.entries(recipe.guides).map(([name, g]) => [name, { kind: g.kind, file: g.file, sha256: g.sha256, bytes: g.bytes }])) } : {}),
  coverage: Object.fromEntries(Object.entries(coverage).map(([slot, share]) => [slot, Math.round(share * 1e4) / 1e4])),
  patches: forward.map((f) => ({
    patch: f.patch, materials: terrainMaterialComponentKey(materials, Object.fromEntries(Object.entries(f.build.record.components).map(([name, c]) => [name, c.key]))),
    files: Object.fromEntries(Object.entries(f.files).map(([name, bytes]) => [name, sha256Bytes(bytes)])),
  })),
};
let written = 0;
for (const f of forward) {
  const dir = path.join(outDir, `patch_${f.patch[0]}_${f.patch[1]}`);
  await mkdir(dir, { recursive: true });
  for (const [name, bytes] of Object.entries(f.files)) if (await writeIfChanged(path.join(dir, name), bytes)) written += 1;
}
await writeIfChanged(path.join(outDir, "manifest.json"), Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
const share = (slot: keyof typeof coverage) => `${(coverage[slot] * 100).toFixed(1)} % ${slot}`;
console.log(`${forward.length} patches, ${seams} shared edges with identical weights, ${constrained} authored samples all dirt -> ${outDir}`);
console.log(`${share("grass")}, ${share("dirt")}, ${share("rock")}; ${written} files written`);
