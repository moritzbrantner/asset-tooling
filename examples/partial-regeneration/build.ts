// Partial regeneration evidence (#139, docs/partial-regeneration.md): the two-component fixture and the reference material
// through fixed edit sequences in one object store, each step checked against a cold build of the same request in a
// fresh store.
//
//   bun examples/partial-regeneration/build.ts [--out <dir>]
//
// <dir> (default: the ignored .artifacts/partial-regeneration) gets report.json (per step: what executed, was reused or
// preserved, the elements generated and the bytes written, and whether it matched the cold build) and each fixture
// step's assembled GLB. No Blender; the real-tree counterpart is examples/tree-partial-regeneration.
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolveAssetObject } from "../../src/asset-store.ts";
import { canonicalJson } from "../../src/canonical.ts";
import { stagesWith, type ComponentBuild, type ComponentBuildOptions } from "../../src/component-builds.ts";
import { SAPLING_FIXTURE, buildSaplingFixture, type SaplingFixture } from "../../src/component-fixture.ts";
import { REFERENCE_MATERIAL, buildReferenceMaterial, type ReferenceMaterial } from "../../src/component-material.ts";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const args = process.argv.slice(2);
const out = path.resolve(args.includes("--out") ? args[args.indexOf("--out") + 1]! : path.join(ROOT, ".artifacts/partial-regeneration"));
await rm(path.join(out, "store"), { recursive: true, force: true });
await mkdir(out, { recursive: true });
const edit = <T>(value: T, change: (copy: T) => void): T => { const copy = structuredClone(value); change(copy); return copy; };

async function sequence<T>(name: string, build: (root: string, value: T, options?: ComponentBuildOptions) => Promise<ComponentBuild>,
  steps: { step: string; value: T; options?: (first: ComponentBuild) => ComponentBuildOptions }[]) {
  const root = path.join(out, "store", name), rows = [];
  let first: ComponentBuild | undefined;
  for (const { step, value, options } of steps) {
    const result = await build(root, value, first && options ? options(first) : undefined);
    first ??= result;
    const coldRoot = await mkdtemp(path.join(os.tmpdir(), "partial-regeneration-cold-"));
    const cold = await build(coldRoot, value);
    await rm(coldRoot, { recursive: true, force: true });
    const matchesCold = canonicalJson(result.record as never) === canonicalJson(cold.record as never);
    if (!matchesCold) throw new Error(`${name} ${step}: the partial build does not match the cold build`);
    rows.push({ step, executed: stagesWith(result, "executed"), reused: stagesWith(result, "reused"), preserved: stagesWith(result, "preserved"), totals: result.totals, matchesCold });
    console.log(`${name} ${step}: executed ${stagesWith(result, "executed").join(", ") || "nothing"} | reused ${result.totals.reused} | preserved ${result.totals.preserved} | ${result.totals.elements} elements | ${result.totals.bytesWritten} bytes`);
    if (result.outputs.assembly) await writeFile(path.join(out, `${name}.${step}.glb`), await resolveAssetObject(root, result.outputs.assembly));
  }
  return rows;
}

const fixture = await sequence<SaplingFixture>("fixture", buildSaplingFixture, [
  { step: "cold", value: SAPLING_FIXTURE },
  { step: "palette", value: edit(SAPLING_FIXTURE, (f) => { f.palette.leaf = "#a8742c"; }) },
  { step: "foliage-reseed", value: edit(SAPLING_FIXTURE, (f) => { f.seeds.foliage = 99; }) },
  { step: "foliage-reseed-preserving-stem", value: edit(SAPLING_FIXTURE, (f) => { f.seeds.foliage = 98; }), options: (first) => ({ preserve: { stem: first.record.components.stem! } }) },
  { step: "stem-topology", value: edit(SAPLING_FIXTURE, (f) => { f.stem.sides = 8; }) },
  { step: "reorder", value: edit(SAPLING_FIXTURE, (f) => f.clusters.reverse()) },
  { step: "add-cluster", value: edit(SAPLING_FIXTURE, (f) => { f.clusters.push({ id: "mid", count: 5, size: 0.25, spread: 0.5 }); }) },
  { step: "remove-cluster", value: edit(SAPLING_FIXTURE, (f) => { f.clusters = f.clusters.filter((c) => c.id !== "low"); }) },
  { step: "denser-crown", value: edit(SAPLING_FIXTURE, (f) => { f.clusters[0]!.count = 18; }) },
  { step: "undo", value: SAPLING_FIXTURE },
]);
const material = await sequence<ReferenceMaterial>("material", buildReferenceMaterial, [
  { step: "cold", value: REFERENCE_MATERIAL },
  { step: "palette", value: edit(REFERENCE_MATERIAL, (m) => { m.palette.high = [190, 150, 110]; }) },
  { step: "normal-strength", value: edit(REFERENCE_MATERIAL, (m) => { m.normalStrength = 12; }) },
  { step: "roughness", value: edit(REFERENCE_MATERIAL, (m) => { m.roughness = [200, 120]; }) },
  { step: "relief-reseed", value: edit(REFERENCE_MATERIAL, (m) => { m.seeds.relief = 43; }) },
  { step: "undo", value: REFERENCE_MATERIAL },
]);
await writeFile(path.join(out, "report.json"), `${JSON.stringify({ schema: "partial-regeneration-report-v1", fixture, material }, null, 2)}\n`);
console.log(`wrote ${path.join(out, "report.json")}`);
