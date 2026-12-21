// Build every guided decal recipe in recipes/ (#140, docs/guided-decals.md): verify its saved guide, run the recipe's
// operations, replay it into a fresh object store and compare bytes, then write PNGs and lineage under the ignored
// .artifacts/guided-decals/. Paths resolve against this file, not the caller's working directory.
import path from "node:path";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolveAssetObject } from "../../src/asset-store.js";
import { canonicalJson } from "../../src/canonical.js";
import { sha256Bytes } from "../../src/hash.js";
import { executeImageEncodePngOperation } from "../../src/image-codec-operations.js";
import { createAssetRef, type AssetRef } from "../../src/operations.js";
import { buildGuidedDecal, guidedDecalLineage, loadGuidedDecalGuides } from "../../src/guided-decal-recipes.js";
import { writeIfChanged } from "../reconcile-file.js";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, "../.."), recipes = path.join(here, "recipes");
const out = path.join(root, ".artifacts/guided-decals");
await mkdir(out, { recursive: true });
const scratch = await mkdtemp(path.join(process.env.TMPDIR ?? path.join(root, ".artifacts"), "guided-decals-replay-"));
const summary: Record<string, unknown>[] = [];
async function png(name: string, source: AssetRef) {
  const result = await executeImageEncodePngOperation(root, { inputs: { source }, parameters: { compressionLevel: 9 } });
  await writeIfChanged(path.join(out, name), await resolveAssetObject(root, createAssetRef(result.outputs.output)));
}
try {
  for (const file of readdirSync(recipes).filter((f) => f.endsWith(".json")).sort()) {
    const recipe = JSON.parse(readFileSync(path.join(recipes, file), "utf8"));
    const read = (guide: string) => {
      const full = path.join(recipes, guide);
      return existsSync(full) ? new Uint8Array(readFileSync(full)) : undefined;
    };
    const guides = loadGuidedDecalGuides(recipe, read);
    const before = Object.fromEntries(Object.values(recipe.guides as Record<string, { file: string }>).map((g) => [g.file, sha256Bytes(read(g.file)!)]));
    const build = await buildGuidedDecal(root, recipe, guides);
    const replay = await buildGuidedDecal(path.join(scratch, build.recipe.id), recipe, loadGuidedDecalGuides(recipe, read));
    const lineage = guidedDecalLineage(build);
    if (replay.decal.sha256 !== build.decal.sha256 || sha256Bytes(guidedDecalLineage(replay)) !== sha256Bytes(lineage)) {
      throw new Error(`${build.recipe.id}: a fresh store replay differs`);
    }
    for (const [guide, sha] of Object.entries(before)) if (sha256Bytes(read(guide)!) !== sha) throw new Error(`${guide} changed during the build`);
    const id = build.recipe.id;
    await png(`${id}.fill.png`, build.fill);
    await png(`${id}.mask.png`, build.mask);
    await png(`${id}.decal.png`, build.decal);
    await writeIfChanged(path.join(out, `${id}.lineage.json`), lineage);
    summary.push({ id, decal: build.decal.sha256, ...build.observations, stages: build.steps.length });
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
await writeIfChanged(path.join(out, "summary.json"), Buffer.from(`${canonicalJson({ decals: summary } as never)}\n`));
console.log(JSON.stringify({ directory: out, decals: summary }, null, 1));
