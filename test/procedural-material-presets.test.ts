// Material Studio physical scale, inherited presets and seed variants (#878).
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { sha256Bytes } from "../src/hash.ts";
import { canonicalJson } from "../src/canonical.ts";
import { defaultMaterialPreset, generateMaterial, normalizeMaterialPreset, type MaterialPreset } from "../src/procedural-materials.ts";
import { PROCEDURAL_MATERIAL_RECIPE_SCHEMA, composeMaterial, normalizeMaterialRecipe, type MaterialRecipe } from "../src/procedural-material-layers.ts";
import {
  MAX_PRESET_INHERITANCE, derivePresetDocument, presetLibrary, presetSha256, resolveMaterialPreset, type PresetLibrary,
} from "../src/procedural-material-presets.ts";
import { paramForPhysicalSize, physicalSize, retileMaterialPreset, sizeForTexelDensity, texelDensity } from "../src/procedural-material-scale.ts";
import { seedContactSheet, seedGroups, seedVariant, variantDocument, variantSeed } from "../src/procedural-material-variants.ts";
import { buildPreset, loadPresetLibrary } from "../scripts/build-procedural-material.ts";

const recipeDir = path.join(import.meta.dir, "..", "examples", "procedural-materials", "recipes");
const crate = (over: Partial<MaterialPreset> = {}) => normalizeMaterialPreset({
  ...defaultMaterialPreset("wood"), id: "test.crate", seed: 890, size: 128, metresPerTile: 1, ...over,
  params: { ...defaultMaterialPreset("wood").params, pattern: "planks", planks: 8, boardsPerRow: 0, ...over.params },
});
const derived = (id: string, parent: MaterialPreset, overrides: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ schema: "procedural-material-preset-v1", id, extends: { id: parent.id, sha256: presetSha256(parent) }, overrides, ...extra });
const lib = (...docs: unknown[]): PresetLibrary => presetLibrary(docs);

describe("inherited presets", () => {
  test("the shipped worn roofs extend their pristine presets and keep their identity", async () => {
    const library = await loadPresetLibrary();
    // presetSha256 of the complete presets these files held before #878; the roof family test pins their pixels.
    const before = { "roof.shingle.worn": "6d462a91131f8e4827f764567ce05adc06972d736fc8458e204e738723306ffd", "roof.shingle.rich.worn": "f6d827fe2d75bd5b1c47b34efcc6fc2d87f035dbb821994136413708de1876e7" };
    for (const [id, sha] of Object.entries(before)) {
      const resolved = resolveMaterialPreset(library.get(id), library);
      expect(resolved.sha256).toBe(sha);
      expect(sha256Bytes(canonicalJson(resolved.preset))).toBe(sha);
      expect(resolved.overrides).toEqual({ params: { moss: 1, grime: 1, missing: 1 } });
      expect(resolved.sources["params.missing"]).toEqual({ source: "override" });
      expect(resolved.sources.seed).toEqual({ source: "inherited", from: resolved.extends!.id });
    }
    for (const doc of library.values()) expect(() => resolveMaterialPreset(doc, library)).not.toThrow();
  });

  test("export and import round-trip: only changed values become overrides, sources name the ancestor that set them", () => {
    const a = crate({ id: "a" });
    const bPreset = normalizeMaterialPreset({ ...a, id: "b", params: { ...a.params, colour: "#5a4030" } });
    const b = derivePresetDocument(a, bPreset);
    expect(b.overrides).toEqual({ params: { colour: "#5a4030" } });
    const cPreset = normalizeMaterialPreset({ ...bPreset, id: "c", seed: 7, params: { ...bPreset.params, knots: .6 } });
    const library = lib(a, b);
    const c = derivePresetDocument(resolveMaterialPreset(b, library).preset, cPreset);
    const resolved = resolveMaterialPreset(JSON.parse(JSON.stringify(c)), lib(a, b, c));
    expect(resolved.preset).toEqual(cPreset);
    expect(resolved.sha256).toBe(presetSha256(cPreset));
    expect(resolved.chain.map((p) => p.id)).toEqual(["b", "a"]);
    expect(resolved.sources.seed).toEqual({ source: "override" });
    expect(resolved.sources["params.knots"]).toEqual({ source: "override" });
    expect(resolved.sources["params.colour"]).toEqual({ source: "inherited", from: "b" });
    expect(resolved.sources["params.planks"]).toEqual({ source: "inherited", from: "a" });
    // A parameter nobody set stays the family default of the generator version.
    expect(resolveMaterialPreset({ ...defaultMaterialPreset("wood"), id: "root", params: { pattern: "planks" } }).sources["params.knots"]).toEqual({ source: "default", generatorVersion: 1 });
  });

  test("invalid and cyclic inheritance fails closed", () => {
    const a = crate({ id: "a" });
    const pin = { id: "a", sha256: presetSha256(a) };
    const doc = (id: string, overrides: unknown, extra: Record<string, unknown> = {}) => ({ schema: "procedural-material-preset-v1", id, extends: pin, overrides, ...extra });
    expect(() => resolveMaterialPreset(doc("a", { seed: 2 }), lib(a))).toThrow("extends itself");
    expect(() => resolveMaterialPreset(doc("b", { seed: 2 }), lib())).toThrow("not in the preset library");
    expect(() => resolveMaterialPreset(doc("b", { seed: 2 }, { extends: { ...pin, sha256: "0".repeat(64) } }), lib(a))).toThrow("re-pin");
    expect(() => resolveMaterialPreset(doc("b", {}), lib(a))).toThrow("overrides is empty");
    expect(() => resolveMaterialPreset(doc("b", { seed: a.seed }), lib(a))).toThrow("repeats the inherited value");
    expect(() => resolveMaterialPreset(doc("b", { family: "stone" }), lib(a))).toThrow("family is never overridden");
    expect(() => resolveMaterialPreset(doc("b", { params: { sheen: 1 } }), lib(a))).toThrow("no parameter sheen");
    expect(() => resolveMaterialPreset(doc("b", { params: { planks: 40 } }), lib(a))).toThrow("Boards per tile");
    expect(() => resolveMaterialPreset(doc("b", { seed: 2 }, { params: { knots: 1 } }), lib(a))).toThrow("only through overrides");
    // A parent edited after the child pinned it fails until the child is reviewed and re-pinned.
    const edited = { ...a, params: { ...a.params, knots: .9 } };
    expect(() => resolveMaterialPreset(doc("b", { seed: 2 }), lib(edited))).toThrow("its effective preset is now");
    // Cycles: x → y → x, and through the library alone.
    const x = { schema: "procedural-material-preset-v1", id: "x", extends: { id: "y", sha256: "1".repeat(64) }, overrides: { seed: 1 } };
    const y = { schema: "procedural-material-preset-v1", id: "y", extends: { id: "x", sha256: "2".repeat(64) }, overrides: { seed: 2 } };
    expect(() => resolveMaterialPreset(x, lib(x, y))).toThrow("inheritance cycle: x → y → x");
    // Chains deeper than the limit.
    const chain: unknown[] = [a];
    let parent = a;
    for (let k = 1; k <= MAX_PRESET_INHERITANCE + 1; k += 1) {
      const child = normalizeMaterialPreset({ ...parent, id: `d${k}`, seed: k + 1000 });
      chain.push(derivePresetDocument(parent, child));
      parent = child;
    }
    expect(() => resolveMaterialPreset(chain[MAX_PRESET_INHERITANCE]!, lib(...chain))).not.toThrow();
    expect(() => resolveMaterialPreset(chain.at(-1)!, lib(...chain))).toThrow(`deeper than ${MAX_PRESET_INHERITANCE}`);
    expect(() => derivePresetDocument(a, a)).toThrow("its own id");
    expect(() => derivePresetDocument(a, { ...a, id: "same" })).toThrow("nothing to override");
    expect(() => derivePresetDocument(a, normalizeMaterialPreset({ ...defaultMaterialPreset("stone"), id: "s" }))).toThrow("family");
    expect(() => presetLibrary([a, a])).toThrow("twice");
  });
});

describe("physical scale", () => {
  test("per-tile parameters read and write as sizes in metres", () => {
    const p = crate();
    expect(physicalSize(p, "planks")).toBe(.125);
    expect(physicalSize(p, "boardsPerRow")).toBe(1);
    expect(physicalSize(p, "knots")).toBeUndefined();
    expect(paramForPhysicalSize(p, "planks", .125)).toBe(8);
    expect(paramForPhysicalSize(p, "planks", .2)).toBe(5);
    expect(() => paramForPhysicalSize(p, "planks", .01)).toThrow("outside");
    const roof = normalizeMaterialPreset({ ...defaultMaterialPreset("roof"), metresPerTile: 2 });
    expect(physicalSize(roof, "widthMin")).toBeCloseTo(.22, 12);
    expect(paramForPhysicalSize(roof, "widthMin", .3)).toBe(.15);
    // Cloth threads step in fours.
    const cloth = normalizeMaterialPreset({ ...defaultMaterialPreset("cloth"), metresPerTile: .7 });
    expect(paramForPhysicalSize(cloth, "threads", .7 / 99) % 4).toBe(0);
  });

  test("retiling keeps feature sizes or fails, and leaves them alone when asked", () => {
    const p = crate();
    const kept = retileMaterialPreset(p, 2);
    expect(kept.preset.params.planks).toBe(16);
    expect(physicalSize(kept.preset, "planks")).toBe(.125);
    expect(kept.preset.params.boardsPerRow).toBe(0);
    expect(kept.drift).toEqual({ planks: 0 });
    expect(retileMaterialPreset(p, 2, { keepFeatureSizes: false }).preset.params.planks).toBe(8);
    expect(() => retileMaterialPreset(p, 4)).toThrow("Boards per tile");
    const cloth = retileMaterialPreset(normalizeMaterialPreset({ ...defaultMaterialPreset("cloth"), metresPerTile: .7 }), .5);
    expect(cloth.preset.params.threads).toBe(68);
    expect(Math.abs(cloth.drift.threads!)).toBeLessThan(.01);
  });

  test("texel density of the worn crate is uniform and matches the kit's 512 px/m", async () => {
    const recipe = normalizeMaterialRecipe(JSON.parse(await readFile(path.join(recipeDir, "wood.planks.crate.worn.json"), "utf8")));
    const report = texelDensity({ recipe }, 512);
    expect(report.base.texelsPerMetre).toBe(512);
    expect(report.layers.map((l) => [l.id, l.texelsPerMetre, l.repeat])).toEqual([["dirt", 512, 2], ["moss", 512, 4]]);
    expect(report.uniform).toBe(true);
    expect(report.target).toEqual({ texelsPerMetre: 512, ratio: 1, matches: true });
    const coarse = texelDensity({ recipe: normalizeMaterialRecipe({ ...recipe, base: { ...recipe.base, size: 256 } }) }, 512);
    expect(coarse.uniform).toBe(false);
    expect(coarse.target?.ratio).toBe(.5);
    expect(sizeForTexelDensity(512, 1)).toBe(512);
    expect(sizeForTexelDensity(512, .7)).toBeUndefined();
  });
});

const smallRecipe = (): MaterialRecipe => normalizeMaterialRecipe({
  schema: PROCEDURAL_MATERIAL_RECIPE_SCHEMA, id: "test.recipe", base: crate(),
  layers: [
    { id: "dirt", kind: "material", preset: { ...defaultMaterialPreset("ground"), id: "test.dirt", size: 128, metresPerTile: 1, params: { kind: "dirt" } },
      mask: [{ source: "noise", scaleMetres: .25, range: [.4, .6] }] },
    { id: "wear", kind: "adjust", lighten: .3, mask: [{ source: "cells", scaleMetres: .25, range: [.5, .5] }] },
  ],
});

describe("seed variants", () => {
  test("variant 0 is the input; seeds derive from the group and index only", () => {
    const p = crate();
    expect(seedVariant({ preset: p }, "base", 0).source.preset).toBe(p);
    const v3 = seedVariant({ preset: p }, "base", 3);
    expect(v3.id).toBe("test.crate.v3");
    expect(v3.source.preset!.seed).toBe(variantSeed(p.seed, "base", 3));
    expect(seedVariant({ preset: p }, "base", 3)).toEqual(v3);
    expect(variantSeed(p.seed, "base", 3)).not.toBe(variantSeed(p.seed, "layer:dirt", 3));
    expect(() => seedVariant({ preset: p }, "layer:dirt", 1)).toThrow("no seed group");
    // The derived document reproduces the variant through the library.
    const doc = variantDocument({ preset: p }, v3);
    expect(doc).toMatchObject({ extends: { id: p.id, sha256: presetSha256(p) }, overrides: { seed: v3.source.preset!.seed } });
    expect(resolveMaterialPreset(doc, lib(p)).preset).toEqual(v3.source.preset!);
  });

  test("a layer group changes that layer's seeds only", () => {
    const r = smallRecipe();
    expect(seedGroups({ recipe: r })).toEqual(["base", "layer:dirt", "layer:wear"]);
    const v = seedVariant({ recipe: r }, "layer:dirt", 2);
    expect(Object.keys(v.seeds)).toEqual(["dirt.mask[0].seed", "dirt.preset.seed"]);
    const changed = v.source.recipe!;
    expect(changed.base).toEqual(r.base);
    expect(changed.layers[1]).toEqual(r.layers[1]!);
    const before = composeMaterial(r), after = composeMaterial(changed);
    expect(sha256Bytes(after.masks.dirt!)).not.toBe(sha256Bytes(before.masks.dirt!));
    expect(sha256Bytes(after.baseColor)).not.toBe(sha256Bytes(before.baseColor));
    // The base surface under the layers is untouched.
    expect(sha256Bytes(generateMaterial(changed.base).baseColor)).toBe(sha256Bytes(generateMaterial(r.base).baseColor));
  });

  test("the contact sheet is reproducible and pinned, and a longer sheet keeps the earlier cells", () => {
    const p = crate();
    const four = seedContactSheet({ preset: p }, { count: 4, cell: 64 });
    expect(four.sheet.width).toBe(4 * 64 + 5 * 4);
    expect(four.sheet.cells[0]!.sha256).toBe(presetSha256(p));
    expect(four.sheet.cells[0]!.baseColorSha256).toBe(sha256Bytes(generateMaterial(p).baseColor));
    expect(seedContactSheet({ preset: p }, { count: 4, cell: 64 }).sheet.sheetSha256).toBe(four.sheet.sheetSha256);
    const six = seedContactSheet({ preset: p }, { count: 6, cell: 64 });
    expect(six.sheet.cells.slice(0, 4).map((c) => c.baseColorSha256)).toEqual(four.sheet.cells.map((c) => c.baseColorSha256));
    expect(four.sheet.sheetSha256).toBe(SHEET_PIN);
    expect(() => seedContactSheet({ preset: p }, { count: 17 })).toThrow("1–16");
    expect(() => seedContactSheet({ preset: p }, { cell: 100 })).toThrow("cell");
  });
});
/** The 4-variant, 64-pixel sheet of the 128² test crate; Material Studio draws the same bytes. */
const SHEET_PIN = "9257e478f50ed9c2929362f5ff0bebfd8a73d834967058f7b5b57795242aef76";

describe("headless build", () => {
  test("a derived preset builds with its inheritance and a seed sheet that round-trips through the CLI", async () => {
    const out = await mkdtemp(path.join(tmpdir(), "material-presets-"));
    try {
      const a = crate({ id: "test.a" });
      const b = derived("test.b", a, { params: { colour: "#5a4030" } });
      const library = lib(a, b);
      const built = await buildPreset(b, out, { generatorSha256: "g", library, seeds: { count: 3, cell: 64 } });
      const provenance = JSON.parse(await readFile(path.join(out, "test.b", "provenance.json"), "utf8"));
      expect(provenance.presetSha256).toBe(presetSha256(built.preset));
      expect(provenance.inheritance.extends).toEqual(b.extends);
      expect(provenance.inheritance.overrides).toEqual({ params: { colour: "#5a4030" } });
      expect(provenance.texelDensity.base.texelsPerMetre).toBe(128);
      expect(existsSync(path.join(out, "test.b", "seeds", "sheet.png"))).toBe(true);
      const seeds = JSON.parse(await readFile(path.join(out, "test.b", "seeds", "seeds.json"), "utf8"));
      expect(provenance.seeds.sheetSha256).toBe(seeds.sheetSha256);
      // Each cell's document rebuilds to the cell's base colour.
      const variantLibrary = lib(a, b, ...seeds.documents.slice(1));
      for (const [k, doc] of seeds.documents.entries()) {
        const rebuilt = await buildPreset(doc, out, { generatorSha256: "g", library: variantLibrary });
        expect(sha256Bytes(rebuilt.maps.baseColor)).toBe(seeds.cells[k].baseColorSha256);
      }
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  });
});
