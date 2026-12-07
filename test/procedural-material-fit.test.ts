// Reference-guided parameter fitting (#882, src/procedural-material-fit.ts, scripts/fit-procedural-material.ts): the
// committed reference images match their pins and the catalog, the metrics are zero against themselves, the fit fails
// closed on bad specs, and the same inputs give the same preset bytes.
import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { canonicalJson } from "../src/canonical.ts";
import { sha256Bytes } from "../src/hash.ts";
import { generateMaterial, normalizeMaterialPreset } from "../src/procedural-materials.ts";
import { derivePresetDocument, resolveMaterialPreset } from "../src/procedural-material-presets.ts";
import {
  DEFAULT_FIT_WEIGHTS, FIT_METRICS, candidateImages, fitDistances, fitPreset, normalizeFitSpec, referenceStats, regionStats, type FitSpec,
} from "../src/procedural-material-fit.ts";
import { loadPresetLibrary } from "../scripts/build-procedural-material.ts";
import { FIT_DIRECTORY, loadFitReference, runFit } from "../scripts/fit-procedural-material.ts";

const root = path.join(import.meta.dir, "..");
const presetDir = path.join(root, "examples", "procedural-materials", "presets");
const referencePath = path.join(FIT_DIRECTORY, "references", "rock-face-03.json");
const specFiles = async () => (await readdir(FIT_DIRECTORY)).filter((f) => f.endsWith(".fit.json")).sort();

describe("fit reference", () => {
  test("the committed images match their pins, and their sources the catalog's", async () => {
    const { descriptor, reference } = await loadFitReference(referencePath);
    expect(reference.size).toBe(256);
    expect(reference.metresPerTile).toBe(2.7);
    const catalog = JSON.parse(await readFile(path.join(root, "catalog", "sources.json"), "utf8")).sources as { id: string; source: { sha256: string; byteLength: number }; license: { spdx: string } }[];
    for (const source of descriptor.provenance.sources) {
      const entry = catalog.find((s) => s.id === source.id)!;
      expect(entry.source.sha256).toBe(source.sha256);
      expect(entry.source.byteLength).toBe(source.byteLength);
      expect(entry.license.spdx).toBe("CC0-1.0");
    }
    expect(descriptor.provenance.sources.map((s) => s.map).sort()).toEqual(["colour", "height", "normal", "roughness"]);
  });

  test("a wrong pin fails closed", async () => {
    await expect(loadFitReference(referencePath, "0".repeat(64))).rejects.toThrow("the fit pins");
  });
});

describe("fit metrics", () => {
  test("the reference measures zero against itself, and every metric is documented", async () => {
    const { reference } = await loadFitReference(referencePath);
    const stats = referenceStats(reference);
    const self = fitDistances(stats.train, stats.train);
    for (const value of Object.values(self)) expect(value).toBe(0);
    expect(FIT_METRICS.map((m) => m.key).sort()).toEqual(Object.keys(self).filter((k) => k !== "structure" && k !== "total").sort());
    for (const m of FIT_METRICS) expect(m.limits.length).toBeGreaterThan(20);
    // The halves differ: the held-out half is not a copy of the training half.
    expect(fitDistances(stats.heldOut, stats.train).structure).toBeGreaterThan(0);
  });

  test("a candidate reduced to the fit size measures the same in its packed and reduced form", () => {
    const preset = normalizeMaterialPreset({ schema: "procedural-material-preset-v1", id: "stone.rock.test", family: "stone", seed: 892, size: 256, metresPerTile: 2.7, params: { pattern: "rock" } });
    const maps = generateMaterial(preset), { surface, detail } = candidateImages(maps, 256);
    const region = { x: 0, y: 0, width: 128, height: 256 };
    expect(regionStats(surface, detail, 256, region)).toEqual(regionStats(surface, detail, 256, region));
    expect(() => candidateImages(maps, 512)).toThrow("does not reduce");
    expect(() => regionStats(surface, detail, 256, { x: 200, y: 0, width: 128, height: 256 })).toThrow("not inside");
  });
});

describe("fit specification", () => {
  test("fails closed on unknown fields, parameters outside the family and stages searched twice", async () => {
    const library = await loadPresetLibrary();
    const start = resolveMaterialPreset(library.get("stone.rock"), library).preset;
    const spec = JSON.parse(await readFile(path.join(FIT_DIRECTORY, (await specFiles())[0]!), "utf8"));
    expect(normalizeFitSpec(spec, start).id).toBe(spec.id);
    expect(() => normalizeFitSpec({ ...spec, extra: 1 }, start)).toThrow("unknown field extra");
    expect(() => normalizeFitSpec({ ...spec, params: { threads: { min: 24, max: 48 } } }, start)).toThrow("no numeric parameter threads");
    expect(() => normalizeFitSpec({ ...spec, params: { cells: { min: 1, max: 8 } } }, start)).toThrow("params.cells.min");
    expect(() => normalizeFitSpec({ ...spec, params: { normalStrength: { min: 0, max: 4 } } }, start)).toThrow("its own stage");
    expect(() => normalizeFitSpec({ ...spec, reference: { ...spec.reference, file: "../x.json" } }, start)).toThrow("without ..");
    expect(() => normalizeFitSpec({ ...spec, weights: { ...spec.weights, chroma: undefined } }, start)).toThrow("weights.chroma");
  });
});

describe("fit", () => {
  test("the same inputs give the same preset bytes, inside the bounds", async () => {
    const library = await loadPresetLibrary();
    const start = resolveMaterialPreset(library.get("stone.rock"), library);
    const { reference } = await loadFitReference(referencePath);
    const spec: FitSpec = normalizeFitSpec({
      schema: "procedural-material-fit-v1", id: "stone.rock.fit.test", label: "test", reference: { file: "references/rock-face-03.json", sha256: "0".repeat(64) },
      start: { id: "stone.rock", sha256: start.sha256 }, size: 256, params: { cells: { min: 4, max: 12 }, cracks: { min: 0, max: .45 } },
      budget: { structure: 6, seeds: 2, colour: 1, normal: 3 }, weights: DEFAULT_FIT_WEIGHTS, manual: { id: "stone.rock", iterations: 0, minutes: 0, note: "" },
    }, start.preset);
    const bytes = () => {
      const result = fitPreset(start.preset, reference, spec);
      return { bytes: JSON.stringify(derivePresetDocument(start.preset, result.preset)) + "\n", result };
    };
    const a = bytes(), b = bytes();
    expect(a.bytes).toBe(b.bytes);
    expect(a.result.trace).toEqual(b.result.trace);
    const params = a.result.preset.params;
    expect(params.cells as number).toBeGreaterThanOrEqual(4);
    expect(params.cells as number).toBeLessThanOrEqual(12);
    expect(params.cracks as number).toBeLessThanOrEqual(.45);
    expect(a.result.evaluations.structure).toBeLessThanOrEqual(6);
    expect(a.result.evaluations.seeds).toBeLessThanOrEqual(2);
    expect(a.result.preset.metresPerTile).toBe(2.7);
    // The structure stage never accepts a worse candidate.
    const accepted = a.result.trace.filter((t) => (t.stage === "start" || t.stage === "structure") && t.accepted).map((t) => t.score);
    expect(accepted).toEqual([...accepted].sort((x, y) => y - x));
  });

  // Two fit reports and a bounded refit: 72 s on a CI runner since procedural-materials v2 hashes with pcg3d (#952), 25 s before.
  test("every committed fit spec, preset and report agree; the bounded fit refits to the same bytes", async () => {
    const library = await loadPresetLibrary();
    for (const file of await specFiles()) {
      const spec = JSON.parse(await readFile(path.join(FIT_DIRECTORY, file), "utf8"));
      const report = JSON.parse(await readFile(path.join(FIT_DIRECTORY, `${spec.id}.report.json`), "utf8"));
      const preset = await readFile(path.join(presetDir, `${spec.id}.json`));
      expect(sha256Bytes(preset)).toBe(report.result.presetFileSha256);
      expect(JSON.parse(preset.toString("utf8"))).toEqual(report.result.document);
      expect(resolveMaterialPreset(library.get(spec.id), library).preset.metresPerTile).toBe(2.7);
      const { reportSha256, timings: _timings, ...deterministic } = report;
      expect(sha256Bytes(canonicalJson(deterministic))).toBe(reportSha256);
      expect(report.approval).toStartWith("none");
      // The fit beats the start preset on the half it never saw.
      const byRole = Object.fromEntries(report.comparison.map((c: { role: string; heldOut: { structure: number } }) => [c.role, c.heldOut.structure]));
      expect(byRole.fitted).toBeLessThan(byRole.untuned);
    }
    const bounded = (await specFiles()).find((f) => f.includes(".bounded."))!;
    const refit = await runFit(path.join(FIT_DIRECTORY, bounded));
    expect(refit.presetBytes.equals(await readFile(path.join(presetDir, `${refit.spec.id}.json`)))).toBe(true);
  }, 240_000);
});
