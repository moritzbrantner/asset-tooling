// Reference-guided parameter fitting (#882, docs/procedural-materials.md#reference-guided-fitting):
//
//   bun scripts/fit-procedural-material.ts [fit.json ...] [--check] [--out <dir>]
//
// Without arguments it runs every `examples/procedural-materials/fits/*.fit.json`. Each spec names a licensed reference
// (a descriptor and its two images, pinned by SHA-256; scripts/build-material-fit-reference.ts prepares them from the
// catalog), a library preset to start from (pinned like a derived preset's parent, #878), the generator parameters and
// bounds to search, the budgets and weights, and the manual tuning to compare with. The fit (src/procedural-material-fit.ts)
// is deterministic, so the same inputs give the same preset bytes.
//
// It writes the fitted preset as an ordinary derived preset (`examples/procedural-materials/presets/<id>.json`, extending
// the start preset) and the report (`fits/<id>.report.json`): the inputs and their hashes, every metric of the start
// preset on the reference's tile, the manual tuning and the fit on the training and the held-out half, the seed spread,
// the search trace and its cost. `timings` are measured on the machine that ran it and are outside `reportSha256`.
// Preview PNGs (the reference's and each candidate's base colour at the fit size) go to `--out`
// (default .artifacts/procedural-materials/fits/). `--check` refits and compares with the committed preset and report
// (everything but the timings) instead of writing; nothing is approved here: the preset is reviewed like any other.
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson } from "../src/canonical.ts";
import { sha256Bytes } from "../src/hash.ts";
import { parseRgba8Image } from "../src/image-rgba8.ts";
import { PROCEDURAL_MATERIALS_GENERATOR, PROCEDURAL_MATERIALS_VERSION, generateMaterial, type MaterialPreset } from "../src/procedural-materials.ts";
import { derivePresetDocument, presetSha256, resolveMaterialPreset } from "../src/procedural-material-presets.ts";
import { retileMaterialPreset } from "../src/procedural-material-scale.ts";
import {
  FIT_METRICS, PROCEDURAL_MATERIAL_FIT_REPORT_SCHEMA, PROCEDURAL_MATERIAL_FIT_VERSION, candidateImages, fitPreset, fitReferenceOf, measureMaps,
  normalizeFitReferenceDescriptor, normalizeFitSpec, referenceStats, type FitReference, type FitReferenceDescriptor,
} from "../src/procedural-material-fit.ts";
import { encodePngImage, loadPresetLibrary } from "./build-procedural-material.ts";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
export const FIT_DIRECTORY = path.join(ROOT, "examples", "procedural-materials", "fits");
const PRESET_DIRECTORY = path.join(ROOT, "examples", "procedural-materials", "presets");

/** Reads a reference descriptor and its images, each checked against its pin. */
export async function loadFitReference(descriptorPath: string, expectedSha256?: string): Promise<{ descriptor: FitReferenceDescriptor; reference: FitReference; sha256: string }> {
  const bytes = await readFile(descriptorPath);
  const sha256 = sha256Bytes(bytes);
  if (expectedSha256 && sha256 !== expectedSha256) throw new Error(`${path.relative(ROOT, descriptorPath)} is ${sha256}, the fit pins ${expectedSha256}`);
  const descriptor = normalizeFitReferenceDescriptor(JSON.parse(bytes.toString("utf8")));
  const image = async (pin: FitReferenceDescriptor["surface"]) => {
    const file = await readFile(path.join(path.dirname(descriptorPath), pin.file));
    if (file.length !== pin.byteLength || sha256Bytes(file) !== pin.sha256) throw new Error(`${pin.file} does not match its pinned SHA-256 and length`);
    return parseRgba8Image(file, { width: descriptor.size, height: descriptor.size }).pixels;
  };
  return { descriptor, reference: fitReferenceOf(descriptor, new Uint8Array(await image(descriptor.surface)), new Uint8Array(await image(descriptor.detail))), sha256 };
}

const fitSourceSha256 = async () => sha256Bytes(await readFile(path.join(ROOT, "src", "procedural-material-fit.ts")));
const generatorSourceSha256 = async () => sha256Bytes(await readFile(path.join(ROOT, "src", "procedural-materials.ts")));

/** Runs one fit; returns the fitted preset document's bytes, the report and preview images. */
export async function runFit(specPath: string) {
  const specBytes = await readFile(specPath);
  const raw = JSON.parse(specBytes.toString("utf8"));
  const library = await loadPresetLibrary();
  const startId = raw?.start?.id;
  if (typeof startId !== "string" || !library.has(startId)) throw new Error(`fit ${path.basename(specPath)} starts from ${String(startId)}, which is not a library preset`);
  const start = resolveMaterialPreset(library.get(startId), library);
  const spec = normalizeFitSpec(raw, start.preset);
  if (spec.start.sha256 !== start.sha256) throw new Error(`fit ${spec.id} pins ${spec.start.id} at ${spec.start.sha256}, which is now ${start.sha256}: review the fit and re-pin it`);
  const { descriptor, reference, sha256: referenceSha256 } = await loadFitReference(path.join(path.dirname(specPath), spec.reference.file), spec.reference.sha256);
  if (!library.has(spec.manual.id)) throw new Error(`fit ${spec.id}'s manual tuning ${spec.manual.id} is not a library preset`);
  const manual = resolveMaterialPreset(library.get(spec.manual.id), library);

  const started = performance.now();
  const result = fitPreset(start.preset, reference, spec);
  const searchMs = performance.now() - started;
  const document = derivePresetDocument(start.preset, result.preset);
  const presetBytes = Buffer.from(JSON.stringify(document) + "\n");
  const fitted = resolveMaterialPreset(document, new Map([...library, [document.id, document]]));

  // The comparison: the start preset as shipped but on the reference's tile (its feature sizes kept), the manual tuning, the fit.
  const untuned = { ...retileMaterialPreset({ ...start.preset, size: spec.size as MaterialPreset["size"] }, reference.metresPerTile).preset, id: `${start.preset.id}` };
  const refStats = referenceStats(reference);
  const measureStarted = performance.now();
  const candidates = [
    { role: "untuned", label: `${start.preset.id} as shipped, retiled to ${reference.metresPerTile} m (feature sizes kept)`, preset: untuned },
    { role: "manual", label: `${manual.preset.id}: manual tuning by eye`, preset: manual.preset },
    { role: "fitted", label: `${fitted.preset.id}: the fit`, preset: fitted.preset },
  ].map((c) => {
    const maps = generateMaterial(c.preset);
    return { ...c, maps, metrics: measureMaps(maps, reference, refStats, spec.weights) };
  });
  // The seed noise floor on the held-out half: the fitted parameters at every seed the fit tried.
  const seedHeldOut = result.seeds.map((s) => ({ seed: s.seed, train: s.structure, heldOut: measureMaps(generateMaterial({ ...fitted.preset, seed: s.seed }), reference, refStats, spec.weights).heldOut.distances.structure }));
  const measureMs = performance.now() - measureStarted;

  const deterministic = {
    schema: PROCEDURAL_MATERIAL_FIT_REPORT_SCHEMA,
    id: spec.id,
    approval: "none: a fitted preset is a candidate for review like any other (docs/procedural-materials.md#reference-guided-fitting)",
    inputs: {
      spec: { file: path.relative(ROOT, specPath).split(path.sep).join("/"), sha256: sha256Bytes(specBytes) },
      reference: { id: descriptor.id, label: descriptor.label, descriptorSha256: referenceSha256, surfaceSha256: descriptor.surface.sha256, detailSha256: descriptor.detail.sha256, metresPerTile: descriptor.metresPerTile, size: descriptor.size, regions: descriptor.regions, sources: descriptor.provenance.sources.map((s) => ({ map: s.map, id: s.id, sha256: s.sha256, spdx: s.spdx })) },
      start: { id: start.preset.id, sha256: start.sha256 },
      manual: { ...spec.manual, sha256: manual.sha256 },
      generator: { name: PROCEDURAL_MATERIALS_GENERATOR, version: PROCEDURAL_MATERIALS_VERSION, sourceSha256: await generatorSourceSha256() },
      fit: { version: PROCEDURAL_MATERIAL_FIT_VERSION, sourceSha256: await fitSourceSha256() },
      params: spec.params, budget: spec.budget, weights: spec.weights,
    },
    metrics: FIT_METRICS,
    result: { document, presetSha256: fitted.sha256, presetFileSha256: sha256Bytes(presetBytes), baseColorSha256: sha256Bytes(candidates[2]!.maps.baseColor) },
    comparison: candidates.map((c) => ({ role: c.role, label: c.label, presetSha256: presetSha256(c.preset), train: c.metrics.train.distances, heldOut: c.metrics.heldOut.distances })),
    statistics: {
      reference: refStats,
      ...Object.fromEntries(candidates.map((c) => [c.role, { train: c.metrics.train.stats, heldOut: c.metrics.heldOut.stats }])),
    },
    seeds: seedHeldOut,
    cost: { evaluations: result.evaluations, perEvaluation: `one ${spec.size}² generation of the ${start.preset.family} family, reduced to ${reference.size}² and measured over the training half`, manual: { iterations: spec.manual.iterations, minutes: spec.manual.minutes } },
    trace: result.trace,
  };
  const report = {
    ...deterministic,
    reportSha256: sha256Bytes(canonicalJson(deterministic)),
    timings: {
      basis: "measured on the machine that wrote this report; outside reportSha256",
      environment: `Bun ${Bun.version}, ${os.cpus()[0]?.model ?? "unknown CPU"} (${os.platform()} ${os.arch()})`,
      searchMs: Math.round(searchMs), perEvaluationMs: Math.round(searchMs / Math.max(1, result.evaluations.total)), comparisonMs: Math.round(measureMs),
    },
  };
  const previews = new Map<string, Uint8Array>();
  const opaque = (surface: Uint8Array) => { const out = Uint8Array.from(surface); for (let i = 3; i < out.length; i += 4) out[i] = 255; return out; };
  previews.set("reference.baseColor.png", encodePngImage(reference.size, reference.size, opaque(reference.surface), true));
  for (const c of candidates) previews.set(`${c.role}.baseColor.png`, encodePngImage(reference.size, reference.size, opaque(candidateImages(c.maps, reference.size).surface), true));
  return { spec, presetBytes, report, previews };
}

const reportBytes = (report: unknown) => Buffer.from(JSON.stringify(report, null, 1) + "\n");
const withoutTimings = (report: Record<string, unknown>) => { const { timings: _, ...rest } = report; return rest; };

if (import.meta.main) {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const outIndex = args.indexOf("--out");
  const outRoot = outIndex >= 0 ? path.resolve(args[outIndex + 1]!) : path.join(ROOT, ".artifacts", "procedural-materials", "fits");
  const specs = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--out").map((a) => path.resolve(a));
  if (!specs.length) for (const f of (await readdir(FIT_DIRECTORY)).filter((f) => f.endsWith(".fit.json")).sort()) specs.push(path.join(FIT_DIRECTORY, f));
  let failed = 0;
  for (const specPath of specs) {
    const { spec, presetBytes, report, previews } = await runFit(specPath);
    const presetPath = path.join(PRESET_DIRECTORY, `${spec.id}.json`), reportPath = path.join(FIT_DIRECTORY, `${spec.id}.report.json`);
    const fitted = report.comparison.find((c) => c.role === "fitted")!, manual = report.comparison.find((c) => c.role === "manual")!;
    console.log(`${spec.id}: ${report.cost.evaluations.total} evaluations in ${(report.timings.searchMs / 1000).toFixed(1)} s; structure train ${fitted.train.structure} (manual ${manual.train.structure}), held-out ${fitted.heldOut.structure} (manual ${manual.heldOut.structure}); preset ${report.result.presetFileSha256.slice(0, 12)}`);
    if (check) {
      const committedPreset = existsSync(presetPath) ? await readFile(presetPath) : null;
      const committedReport = existsSync(reportPath) ? JSON.parse(await readFile(reportPath, "utf8")) : null;
      if (!committedPreset || !committedPreset.equals(presetBytes)) { console.error(`${path.relative(ROOT, presetPath)} differs from a refit`); failed += 1; }
      if (!committedReport || canonicalJson(withoutTimings(committedReport)) !== canonicalJson(withoutTimings(JSON.parse(reportBytes(report).toString("utf8"))))) { console.error(`${path.relative(ROOT, reportPath)} differs from a refit (timings aside)`); failed += 1; }
      continue;
    }
    await writeFile(presetPath, presetBytes);
    await writeFile(reportPath, reportBytes(report));
    const out = path.join(outRoot, spec.id);
    await mkdir(out, { recursive: true });
    for (const [name, bytes] of previews) await writeFile(path.join(out, name), bytes);
    console.log(`  wrote ${path.relative(ROOT, presetPath)}, ${path.relative(ROOT, reportPath)} and previews in ${path.relative(ROOT, out) || out}`);
  }
  if (failed) process.exit(1);
}
