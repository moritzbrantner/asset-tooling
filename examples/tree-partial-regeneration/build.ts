// Partial regeneration on a real Greyhaven tree (#139, docs/greyhaven-trees.md#partial-regeneration):
//
//   ASSET_TOOLING_BLENDER=<pinned blender> bun examples/tree-partial-regeneration/build.ts [--piece alder] [--out <dir>]
//
// builds one tree's components, then a fixed edit sequence in the same object store: a foliage reseed, a palette edit
// and an undo. Each step's assembled levels go to <dir>/<step>.<variant>.glb and report.json records what every step
// executed, reused or preserved, the elements and bytes it generated, and which attributes of the assembled bark and
// leaves are identical to the accepted tree's. <dir> defaults to the ignored .artifacts/tree-partial-regeneration.
// examples/tree-partial-regeneration/review.py renders the steps side by side.
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolveAssetObject } from "../../src/asset-store.ts";
import { stagesWith, type ComponentBuild } from "../../src/component-builds.ts";
import { TREE_LEVELS, buildGreyhavenTreeComponents, compareTreePrimitives, treeComponentVariant, type TreeComponentRequest } from "../../scripts/greyhaven-tree-components.ts";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const args = process.argv.slice(2), option = (name: string, fallback: string) => (args.includes(name) ? args[args.indexOf(name) + 1]! : fallback);
// A grown crown (the oak and beech grow season by season since #1039 and build no components yet).
const piece = option("--piece", "alder") as TreeComponentRequest["piece"];
const out = path.resolve(option("--out", path.join(ROOT, ".artifacts/tree-partial-regeneration")));
await mkdir(out, { recursive: true });

// The accepted tree, then a new crown on the same trunk, then an autumn palette on the accepted crown, then undo.
const ACCEPTED: TreeComponentRequest = { piece };
const STEPS: { name: string; request: TreeComponentRequest; note: string }[] = [
  { name: "accepted", request: ACCEPTED, note: "the kit's tree, every seed group at the individual's seed" },
  { name: "foliage-reseed", request: { piece, seeds: { foliage: 20261209 } }, note: "a new crown (foliage seed group) on the accepted trunk and branches" },
  { name: "palette", request: { piece, set: { "grow.sun": "#c08a32", "grow.shade": "#4a3014" } }, note: "the accepted crown in another palette" },
  { name: "undo", request: ACCEPTED, note: "back to the accepted tree" },
];

const report: Record<string, unknown>[] = [];
let accepted: ComponentBuild | undefined;
for (const step of STEPS) {
  const started = Date.now();
  const build = await buildGreyhavenTreeComponents(out, step.request);
  const seconds = (Date.now() - started) / 1000;
  accepted ??= build;
  const levels: Record<string, unknown> = {};
  for (const level of TREE_LEVELS) {
    const variant = treeComponentVariant(level), id = `assembly.lod${level}`;
    const bytes = new Uint8Array(await resolveAssetObject(out, build.outputs[id]!));
    await writeFile(path.join(out, `${step.name}.${variant}.glb`), bytes);
    levels[variant] = {
      sha256: build.outputs[id]!.sha256,
      identicalToAccepted: await compareTreePrimitives(new Uint8Array(await resolveAssetObject(out, accepted.outputs[id]!)), bytes),
    };
  }
  const foliage = build.stages.find((stage) => stage.id === "foliage")!;
  report.push({
    step: step.name, note: step.note, request: step.request, executed: stagesWith(build, "executed"), reused: stagesWith(build, "reused"),
    totals: build.totals, wallSeconds: seconds,
    stages: build.stages.map(({ id, status, elements, bytesWritten, output, observations }) => ({ id, status, elements, bytesWritten, sha256: output.sha256, generated: observations.generated ?? null })),
    crown: { cards: foliage.observations.cards, crownTop: foliage.observations.crownTop, heightDeviation: foliage.observations.heightDeviation },
    levels,
  });
  console.log(`${step.name}: executed ${stagesWith(build, "executed").join(", ") || "nothing"}; reused ${build.totals.reused}; ${build.totals.elements} elements, ${build.totals.bytesWritten} bytes written; ${seconds.toFixed(1)} s`);
}
await writeFile(path.join(out, "report.json"), `${JSON.stringify({ schema: "tree-partial-regeneration-report-v1", piece, steps: report }, null, 2)}\n`);
console.log(`wrote ${path.join(out, "report.json")}`);
