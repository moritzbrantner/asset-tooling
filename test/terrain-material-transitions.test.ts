// Grass/dirt/rock material transitions over terrain patches (#881, docs/terrain-patches.md#material-transitions):
// adjacent patch seams, authored road and settlement constraints, Material Studio preset pins, the workbench export
// round trip and the game camera preview.
import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { canonicalJson } from "../src/canonical.js";
import { presetLibrary, resolveMaterialPreset } from "../src/procedural-material-presets.js";
import {
  decodeTerrainMaterialPng, encodeTerrainMaterialPng, normalizeTerrainMaterialRecipe, resolveTerrainMaterials, terrainMaterialComponentKey,
  terrainMaterialCoverage, terrainMaterialWeights, type TerrainMaterialRecipe,
} from "../src/terrain-material-transitions.js";
import {
  generateTerrainPatch, loadTerrainPatchGuides, scatterTerrainDetail, terrainPatchComponentKeys, type TerrainPatch, type TerrainPatchRecipe, type Vec2,
} from "../src/terrain-patch-recipes.js";
import { createTerrainWorkbenchExport, readTerrainWorkbenchExport } from "../src/terrain-workbench-export.js";
import { TerrainWorkbenchSession } from "../src/browser/terrain-workbench-compute.js";
import { declareTerrainGuide, decodeMaterialsParam, encodeMaterialsParam, materialFieldForError, terrainWorkbenchRecipe, withTerrainGuide } from "../src/browser/terrain-workbench-state.js";
import { GREYHAVEN_CAMERA, fieldHeight, renderTerrainGameView, stitchTerrainField, terrainMaterialTexture } from "../src/browser/terrain-game-view.js";

const exampleDir = path.resolve(import.meta.dir, "../examples/terrain-patches");
const read = (file: string) => { try { return readFileSync(path.join(exampleDir, file)); } catch { return undefined; } };
const fullRecipe = terrainWorkbenchRecipe(JSON.parse(readFileSync(path.join(exampleDir, "recipe-road-settlement.json"), "utf8")));
const materials = normalizeTerrainMaterialRecipe(JSON.parse(readFileSync(path.join(exampleDir, "materials.json"), "utf8")), fullRecipe);
const guides = loadTerrainPatchGuides(fullRecipe, read);
const library = presetLibrary(readdirSync(path.join(exampleDir, "../procedural-materials/presets")).filter((f) => f.endsWith(".json")).sort()
  .map((f) => JSON.parse(readFileSync(path.join(exampleDir, "../procedural-materials/presets", f), "utf8"))));
/** The road example at 33×33 samples of 2 m per patch, so the suite stays fast; it still spans the same 128 m. */
const recipe: TerrainPatchRecipe = terrainWorkbenchRecipe({ ...fullRecipe, samples: [33, 33], sampleSpacing: 2 });

const weightsOf = (r: TerrainPatchRecipe, m: TerrainMaterialRecipe, p: TerrainPatch) => terrainMaterialWeights(r, m, p);
const sampleOf = (weights: Uint8Array, k: number) => [...weights.subarray(k * 4, k * 4 + 4)];

test("adjacent patches share their edge weights, in any generation order and at negative indices", () => {
  const patches: Vec2[] = [[-2, -1], [-1, -1], [-2, 0], [-1, 0], [0, 0]];
  const forward = patches.map((p) => generateTerrainPatch(recipe, p, guides));
  const backward = [...patches].reverse().map((p) => generateTerrainPatch(recipe, p, guides)).reverse();
  const weights = forward.map((p) => weightsOf(recipe, materials, p));
  backward.forEach((p, i) => expect(weightsOf(recipe, materials, p)).toEqual(weights[i]!));
  const [w, d] = recipe.samples;
  let edges = 0;
  forward.forEach((p, i) => {
    const east = forward.findIndex((q) => q.patch[0] === p.patch[0] + 1 && q.patch[1] === p.patch[1]);
    const south = forward.findIndex((q) => q.patch[0] === p.patch[0] && q.patch[1] === p.patch[1] + 1);
    for (let j = 0; east >= 0 && j < d; j += 1) expect(sampleOf(weights[i]!, j * w + w - 1)).toEqual(sampleOf(weights[east]!, j * w));
    for (let s = 0; south >= 0 && s < w; s += 1) expect(sampleOf(weights[i]!, (d - 1) * w + s)).toEqual(sampleOf(weights[south]!, s));
    edges += (east >= 0 ? 1 : 0) + (south >= 0 ? 1 : 0);
  });
  expect(edges).toBe(5);
  // Every sample's three weights sum to 255.
  for (const image of weights) for (let k = 0; k < image.length; k += 4) expect(image[k]! + image[k + 1]! + image[k + 2]!).toBe(255);
});

test("authored road and settlement guides keep their constraints through height, detail and materials", () => {
  const settlement = fullRecipe.edits.find((e) => e.kind === "flatten")!;
  let road = 0, pad = 0;
  for (const patch of [[-1, -1], [0, -1], [-1, 0], [0, 0]] as Vec2[]) {
    const p = generateTerrainPatch(recipe, patch, guides), weights = weightsOf(recipe, materials, p), detail = scatterTerrainDetail(p);
    for (let k = 0; k < p.width * p.depth; k += 1) {
      const authored = Math.max(p.paint.road![k]!, p.paint.settlement![k]!);
      if (authored === 255) {
        // Fully authored: all dirt, no grass or rock, whatever the slope.
        expect(sampleOf(weights, k)).toEqual([0, 255, 0, 255]);
        // ...and no cosmetic detail is allowed there.
        expect(p.exclusion[k]).toBe(255);
      }
      if (p.paint.road![k] === 255) road += 1;
      if (p.paint.settlement![k] === 255) {
        pad += 1;
        // The settlement pad is levelled to its declared height.
        expect(Math.abs(recipe.height.min + p.heights[k]! * recipe.height.precision - (settlement as { height: number }).height)).toBeLessThan(0.002);
      }
    }
    for (const instance of detail) {
      const layer = recipe.detail.find((l) => l.id === instance.layer)!;
      // Detail never sits where the road or settlement exclusion is above the layer's limit.
      const gx = Math.round((instance.position[0] - p.origin[0]) / recipe.sampleSpacing), gz = Math.round((instance.position[2] - p.origin[1]) / recipe.sampleSpacing);
      if (gx >= 0 && gz >= 0 && gx < p.width && gz < p.depth && p.exclusion[gz * p.width + gx] === 255) expect(layer.maxExclusion).toBeGreaterThanOrEqual(1);
    }
  }
  expect(road).toBeGreaterThan(20);
  expect(pad).toBeGreaterThan(20);
});

test("rock follows slope and grass the flat ground away from authored masks", () => {
  const flat = { ...materials, breakup: { ...materials.breakup, slopeDegrees: 0 } };
  const p = generateTerrainPatch(recipe, [0, 0], guides), weights = weightsOf(recipe, flat, p);
  for (let k = 0; k < p.width * p.depth; k += 1) {
    if (p.paint.road![k]! > 0 || p.paint.settlement![k]! > 0) continue;
    const slope = p.slope[k]! * 90 / 255;
    if (slope >= flat.rock.slopeDegrees[1]) expect(weights[k * 4 + 2]).toBe(255);
    if (slope <= flat.dirt.slopeDegrees[0]) expect(weights[k * 4]).toBe(255);
  }
  const coverage = terrainMaterialCoverage([weights]);
  expect(coverage.grass + coverage.dirt + coverage.rock).toBeCloseTo(1, 10);
  expect(coverage.rock).toBeGreaterThan(0);
});

test("material weights are a separate component: their key reads the height and dirt masks only", () => {
  const keys = terrainPatchComponentKeys(recipe, [0, 0]), key = terrainMaterialComponentKey(materials, keys);
  // A paint layer the transitions do not read, and the detail layers, leave the key alone.
  const meadowMoved = terrainPatchComponentKeys({ ...recipe, guides: { ...recipe.guides!, meadow: { ...recipe.guides!.meadow!, origin: [-60, -60] } } }, [0, 0]);
  expect(terrainMaterialComponentKey(materials, meadowMoved)).toBe(key);
  const reseeded = terrainPatchComponentKeys({ ...recipe, detail: recipe.detail.map((l) => ({ ...l, seed: 9 })) }, [0, 0]);
  expect(terrainMaterialComponentKey(materials, reseeded)).toBe(key);
  // The road mask, the height and the transitions themselves change it.
  const wider = terrainPatchComponentKeys({ ...recipe, paint: { ...recipe.paint, road: [{ kind: "polyline", points: { guide: "road" }, width: 5, falloff: 1.5 }] } }, [0, 0]);
  expect(terrainMaterialComponentKey(materials, wider)).not.toBe(key);
  expect(terrainMaterialComponentKey(materials, terrainPatchComponentKeys({ ...recipe, seed: 7 }, [0, 0]))).not.toBe(key);
  expect(terrainMaterialComponentKey({ ...materials, rock: { slopeDegrees: [31, 42] } }, keys)).not.toBe(key);
});

test("transitions pin Material Studio presets and fail closed", () => {
  const presets = resolveTerrainMaterials(materials, library);
  expect([presets.grass.id, presets.dirt.id, presets.rock.id]).toEqual(["ground.grass", "ground.dirt", "stone.rock"]);
  const pin = (slot: "grass" | "dirt" | "rock", value: { id: string; sha256: string }) => ({ ...materials, materials: { ...materials.materials, [slot]: value } });
  expect(() => resolveTerrainMaterials(pin("rock", { ...materials.materials.rock, sha256: "0".repeat(64) }), library)).toThrow(/materials.rock: preset 'stone.rock' is [0-9a-f]{64}, not the pinned 0{64}/);
  expect(() => resolveTerrainMaterials(pin("grass", { id: "ground.nowhere", sha256: "0".repeat(64) }), library)).toThrow(/not in the Material Studio library/);
  const oak = resolveMaterialPreset(library.get("wood.planks.oak"), library);
  expect(() => resolveTerrainMaterials(pin("grass", { id: "wood.planks.oak", sha256: oak.sha256 }), library)).toThrow(/is wood, not ground/);
  expect(() => normalizeTerrainMaterialRecipe({ ...materials, dirt: { ...materials.dirt, paint: ["trail"] } }, recipe)).toThrow(/dirt.paint\[0\] 'trail' is not a paint mask/);
  expect(() => normalizeTerrainMaterialRecipe({ ...materials, rock: { slopeDegrees: [40, 30] } })).toThrow(/rock.slopeDegrees\[0\] must be below/);
  expect(() => normalizeTerrainMaterialRecipe({ ...materials, extra: 1 })).toThrow(/unknown field extra/);
  expect(materialFieldForError("rock.slopeDegrees[0] must be below rock.slopeDegrees[1]")).toBe("rock.slopeDegrees.0");
  expect(materialFieldForError("dirt.paint[0] 'trail' is not a paint mask of the terrain recipe")).toBe("dirt.paint");
  expect(materialFieldForError("materials.rock: preset 'stone.rock' is a, not the pinned b")).toBe("materials.rock");
  expect(decodeMaterialsParam(encodeMaterialsParam(materials))).toEqual(materials);
  expect(decodeMaterialsParam("%%%")).toBeUndefined();
});

test("materials.png round-trips its weights", () => {
  const p = generateTerrainPatch(recipe, [-1, 0], guides), weights = weightsOf(recipe, materials, p);
  const png = encodeTerrainMaterialPng(p.width, p.depth, weights);
  expect(decodeTerrainMaterialPng(png, p.width, p.depth)).toEqual(weights);
  expect(encodeTerrainMaterialPng(p.width, p.depth, weights)).toEqual(png);
});

test("the workbench export reproduces the session's build from the file alone", async () => {
  const bundle = createTerrainWorkbenchExport(recipe, materials, read);
  expect(Object.keys(bundle.guides).sort()).toEqual(["guides/clearing.rgba8.json", "guides/meadow.rgba8.json", "guides/trail.polyline.json"]);
  const text = JSON.stringify(bundle, null, 2), back = readTerrainWorkbenchExport(JSON.parse(text));
  expect(canonicalJson(back.recipe)).toBe(canonicalJson(recipe));
  expect(back.materials).toEqual(materials);
  // The page's session, given the bundle's guide bytes, builds what the reference path builds from the repository files.
  const session = new TerrainWorkbenchSession();
  const built = await session.run(back.recipe, [], { guideFiles: back.files, materials: back.materials });
  for (const patch of built) {
    const reference = generateTerrainPatch(recipe, patch.patch, guides);
    expect(patch.heights).toEqual(reference.heights);
    expect(patch.materials!.weights).toEqual(weightsOf(recipe, materials, reference));
    expect(patch.materials!.executed).toBe(true);
  }
  // A transitions-only edit reuses every terrain component and re-weights each patch once.
  const edited = await session.run(back.recipe, [], { guideFiles: back.files, materials: { ...materials, rock: { slopeDegrees: [26, 38] } } });
  expect(edited.every((p) => p.stages.executed.length === 0 && p.materials!.executed)).toBe(true);
  const again = await session.run(back.recipe, [], { guideFiles: back.files, materials: { ...materials, rock: { slopeDegrees: [26, 38] } } });
  expect(again.every((p) => !p.materials!.executed)).toBe(true);
  // Tampered or undeclared guide bytes fail before anything builds.
  const tampered = JSON.parse(text);
  tampered.guides["guides/trail.polyline.json"] = Buffer.from("{}").toString("base64");
  expect(() => readTerrainWorkbenchExport(tampered)).toThrow(/guide 'road'.*bytes|does not match/);
  expect(() => readTerrainWorkbenchExport({ ...JSON.parse(text), guides: { ...bundle.guides, "guides/other.json": "" } })).toThrow(/does not declare/);
  const missing = JSON.parse(text);
  delete missing.guides["guides/clearing.rgba8.json"];
  expect(() => readTerrainWorkbenchExport(missing)).toThrow(/guide 'settlement' \(guides\/clearing.rgba8.json\) is missing/);
  await expect(session.run(back.recipe, [], {})).rejects.toThrow(/is missing/);
});

test("attached guide files get a declaration: polylines as is, masks across the grid", () => {
  const { guides: _declared, ...rest } = recipe;
  const plain = terrainWorkbenchRecipe({ ...rest, schemaVersion: 2, edits: [], exclusions: [], paint: {}, detail: [] });
  const trail = read("guides/trail.polyline.json")!, mask = read("guides/meadow.rgba8.json")!;
  const polyline = declareTerrainGuide(plain, "trail.polyline.json", trail);
  expect(polyline).toEqual({ kind: "polyline", file: "guides/trail.polyline.json", sha256: fullRecipe.guides!.road!.sha256, bytes: trail.byteLength });
  const declared = declareTerrainGuide(plain, "meadow.rgba8.json", mask);
  expect(declared).toMatchObject({ kind: "mask", width: 64, height: 64, pixelSize: 2, origin: [-63, -63], filter: "bilinear", outside: "zero" });
  const guided = withTerrainGuide(withTerrainGuide(plain, "trail", polyline), "meadow", declared);
  expect(guided.schemaVersion).toBe(3);
  expect(Object.keys(loadTerrainPatchGuides(guided, (file) => (file.endsWith("trail.polyline.json") ? trail : mask)))).toEqual(["meadow", "trail"]);
  expect(() => declareTerrainGuide(plain, "notes.txt", new TextEncoder().encode("hello"))).toThrow(/not a JSON guide file/);
});

test("the game camera sees the terrain at the focus and the sky above the horizon", () => {
  const patches = ([[-1, -1], [0, -1], [-1, 0], [0, 0]] as Vec2[]).map((patch) => {
    const p = generateTerrainPatch(recipe, patch, guides);
    return { patch, heights: p.heights, weights: weightsOf(recipe, materials, p) };
  });
  const field = stitchTerrainField(recipe, patches);
  // Sample (5, 3) of patch (0, 0) sits at world (10, 6): the stitched field returns its height exactly.
  expect(fieldHeight(field, 10, 6)).toBeCloseTo(recipe.height.min + patches[3]!.heights[3 * recipe.samples[0] + 5]! * recipe.height.precision, 4);
  const flat = (rgb: [number, number, number]) => { const base = new Uint8Array(4 * 4 * 4); for (let k = 0; k < 16; k += 1) base.set([...rgb, 255], k * 4); return terrainMaterialTexture(4, base, 2); };
  const textures = { grass: flat([40, 160, 40]), dirt: flat([150, 100, 50]), rock: flat([128, 128, 128]) };
  const camera = { ...GREYHAVEN_CAMERA, focus: [14, -8] as Vec2, yaw: 0 };
  const image = renderTerrainGameView(field, textures, camera, 64, 36);
  expect(renderTerrainGameView(field, textures, camera, 64, 36)).toEqual(image);
  const at = (x: number, y: number) => [...image.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 3)];
  const centre = at(32, 18), top = at(32, 0);
  // The focus is ground: not the sky colour. The top row looks above the horizon at this pitch: sky blue dominates.
  expect(centre).not.toEqual(top);
  expect(top[2]!).toBeGreaterThan(top[0]!);
  const neutral = renderTerrainGameView({ ...field, weights: undefined }, undefined, camera, 64, 36);
  expect(neutral.length).toBe(image.length);
});
