// Kits that live in another repository (docs/kits-in-games.md).
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { Document } from "@gltf-transform/core";
import { readKitRecipe, writeFinishedKit } from "../src/game-kit.ts";
import { Document as Exported } from "../src/gltf.ts";
import { kitBudget } from "../scripts/report-kit-costs.ts";

const temporary = async (work: (folder: string) => Promise<void>) => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "game-kit-"));
  try { await work(folder); } finally { await rm(folder, { recursive: true, force: true }); }
};

test("a kit's own recipe comes before the shared one of the same name", () => temporary(async (folder) => {
  await writeFile(path.join(folder, "kit_common.py"), "# mine\n");
  assert.equal(new TextDecoder().decode((await readKitRecipe(folder, "kit_common.py")).bytes), "# mine\n");
  await rm(path.join(folder, "kit_common.py"));
  assert.deepEqual((await readKitRecipe(folder, "kit_common.py")).bytes, await readFile(new URL("../adapters/blender/kit_common.py", import.meta.url)));
  await assert.rejects(readKitRecipe(folder, "../kit_common.py"), /basename/);
}));

test("a finished kit replaces the one before and says what is new", () => temporary(async (folder) => {
  const bundle = path.join(folder, "bundle"), finished = path.join(folder, "game/assets/kits/huts"), ref = path.join(folder, "export.ref.json");
  await mkdir(path.join(bundle, "resources"), { recursive: true });
  await writeFile(path.join(bundle, "manifest.json"), "{}");
  await writeFile(ref, "{}");
  for (const name of ["a.bin", "b.bin"]) await writeFile(path.join(bundle, "resources", name), name);
  assert.deepEqual(await writeFinishedKit({ bundleDir: bundle, exportRefPath: ref, lineage: { from: "here" } }, finished), { files: 4, changed: 4 });
  await rm(path.join(bundle, "resources/a.bin"));
  await writeFile(path.join(bundle, "resources/c.bin"), "c");
  assert.deepEqual(await writeFinishedKit({ bundleDir: bundle, exportRefPath: ref, lineage: { from: "elsewhere" } }, finished), { files: 4, changed: 1 });
  assert.deepEqual((await readdir(path.join(finished, "resources"))).sort(), ["b.bin", "c.bin"]);
  assert.ok((await stat(path.join(finished, "export.ref.json"))).isFile());
  // A game that loads single files gets those, and nothing of the bundle.
  await writeFile(path.join(folder, "huts.glb"), "huts");
  assert.deepEqual(await writeFinishedKit({ bundleDir: bundle, exportRefPath: ref, lineage: {} }, finished, ["huts.glb"]), { files: 1, changed: 1 });
  assert.deepEqual((await readdir(finished)).sort(), ["huts.glb", "lineage.json"]);
}));

test("other repositories get this repository's copy of glTF-Transform", () => {
  assert.equal(Exported, Document);
});

test("a kit's budget is stated in megabytes and leaves out what it does not limit", () => {
  assert.deepEqual(kitBudget({ materials: 1, textureMemoryMB: 2, downloadMB: 3, maxTriangles: 4 }), { materials: 1, textureMemoryBytes: 2 << 20, downloadBytes: 3 << 20, maxTriangles: 4 });
});
