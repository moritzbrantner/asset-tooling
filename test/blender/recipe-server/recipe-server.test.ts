// The recipe server's warm Blender on real recipes (#1067, docs/recipe-server.md): every Blender run of a sample of the
// trees (the sapling's eight components, the bare dead oak), a pine, an Outpost house and a fence style is run warm
// and cold and must be byte-identical; steady warm runs give a cold build's record and outputs; a slider's superseded
// run is cancelled on the warm Blender; a preview's edits, accepted, give a kit run of the saved manifest the same
// bytes. Simulated oak and beech build their baked levels. A recipe that depends on its process is sent back to
// cold Blender, saying why. This suite skips unless
// ASSET_TOOLING_BLENDER names the pinned Blender (with BLENDER_TESTS=1); its payloads are in suite.json.
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import test from "node:test";
import { resolveAssetObject } from "../../../src/asset-store.ts";
import { runBlenderRecipe } from "../../../src/blender-recipe-run.ts";
import { readBlenderRecipeSource } from "../../../src/blender-recipe-source.ts";
import { blenderScriptSpec } from "../../../src/blender-script-spec.ts";
import { WarmBlender, installWarmBlender, withBlenderSteps, type BlenderStep } from "../../../src/blender-warm.ts";
import { canonicalJson } from "../../../src/canonical.ts";
import { generateAsset } from "../../../src/core.ts";
import { sha256Bytes } from "../../../src/hash.ts";
import { TREE_WOOD_MATERIAL, buildGreyhavenTrees, createTreeSpec, importTreeBarkSources, treeSpecies, validateTreesManifest } from "../../../scripts/build-greyhaven-trees.ts";
import { buildGreyhavenTreeComponents } from "../../../scripts/greyhaven-tree-components.ts";
import { RECIPE_FAMILIES, recipeServer } from "../../../scripts/recipe-server.ts";

const skip = process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to the pinned Blender and BLENDER_TESTS=1";
const REPOSITORY = path.resolve(import.meta.dir, "../../..");

/** A server over a repository of its own (saving writes nothing in this checkout) and a warm Blender. */
async function serve(scratch: string, check: "first" | "always" | "off") {
  const root = path.join(scratch, "repository");
  await mkdir(path.join(root, "assets", "recipes"), { recursive: true });
  for (const family of RECIPE_FAMILIES) await writeFile(path.join(root, family.manifest), await readFile(path.join(REPOSITORY, family.manifest)));
  const pool = await new WarmBlender({ workers: 2 }).start();
  const installed = installWarmBlender(pool, { check });
  const handler = recipeServer({ root, work: path.join(scratch, "work"), warm: { pool, verdicts: installed.verdicts, check } });
  const post = async (pathname: string, body: unknown) => (await handler.fetch(new Request(`http://127.0.0.1:4175${pathname}`, { method: "POST", body: JSON.stringify(body) }))).json() as Promise<any>;
  const close = async () => { installed.restore(); await pool.close(); };
  return { root, pool, installed, handler, post, run: (body: unknown) => post("/api/runs?wait=1", body), close };
}

test("warm Blender runs are byte-identical to cold runs for trees, a pine, an Outpost house and fence pieces", { skip, timeout: 1_500_000 }, async () => {
  const scratch = await mkdtemp(path.join(os.tmpdir(), "recipe-server-identity-"));
  const server = await serve(scratch, "always");
  try {
    let sapling: any;
    for (const request of [
      { recipe: "greyhaven-trees", piece: "sapling" },
      { recipe: "greyhaven-trees", piece: "dead-oak", build: "lod0" },
      { recipe: "greyhaven-pines", piece: "pine-sapling", build: "lod0" },
      { recipe: "outpost-house", variant: "gable-house" },
      { recipe: "fence-wall", variant: "stone-wall", build: "lod0" },
    ]) {
      const run = await server.run(request);
      assert.equal(run.status, "done", JSON.stringify(run.error));
      assert.ok(run.blender.length > 0, `${JSON.stringify(request)} ran Blender`);
      // Each Blender run ran warm and cold side by side; "checked" means the output and observations were identical.
      for (const step of run.blender as BlenderStep[]) assert.equal(step.mode, "checked", `${step.asset} ${step.recipe}: ${step.reason}`);
      if (request.piece === "sapling") sapling = run;
    }
    assert.deepEqual([...server.installed.verdicts.values()].filter((verdict) => verdict.verdict !== "warm"), []);
    assert.deepEqual(Object.keys(sapling.outputs), ["structure", "bark.lod0", "bark.lod1", "bark.lod2", "foliage", "assembly.lod0", "assembly.lod1", "assembly.lod2"]);
  } finally {
    await server.close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("steady warm runs build what a cold build builds, and a superseded run is cancelled on the warm Blender", { skip, timeout: 1_500_000 }, async () => {
  const scratch = await mkdtemp(path.join(os.tmpdir(), "recipe-server-steady-"));
  const server = await serve(scratch, "off");
  try {
    // Warm only (no check): the sapling after the processes have run other recipes, against a cold build.
    await server.run({ recipe: "fence-wall", variant: "rail-fence", build: "lod0" });
    const warm = await server.run({ recipe: "greyhaven-trees", piece: "sapling", seeds: { foliage: 4242 } });
    assert.equal(warm.status, "done", JSON.stringify(warm.error));
    assert.ok(warm.blender.every((step: BlenderStep) => step.mode === "warm"));
    server.installed.restore();
    const cold = await buildGreyhavenTreeComponents(path.join(scratch, "cold"), { piece: "sapling", seeds: { foliage: 4242 } });
    assert.deepEqual(warm.record, cold.record);
    assert.deepEqual(Object.fromEntries(Object.entries(warm.outputs).map(([id, ref]: [string, any]) => [id, ref.sha256])),
      Object.fromEntries(Object.entries(cold.outputs).map(([id, ref]) => [id, ref.sha256])));

    // A slider: the skeleton while dragging, then the full build on release; each later run on the channel cancels the
    // one before it, killing the warm Blender running it.
    const again = installWarmBlender(server.pool, { check: "off" });
    // The birch, a grown broadleaf the server builds as components; the oak and beech grow season by season (#1039) now.
    try {
      const dragged = await server.post("/api/runs", { recipe: "greyhaven-trees", piece: "birch", set: { height: 11 }, build: "lod0", channel: "drag" });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const skeleton = await server.run({ recipe: "greyhaven-trees", piece: "birch", set: { height: 11.5 }, build: "structure", channel: "drag" });
      const released = await server.run({ recipe: "greyhaven-trees", piece: "birch", set: { height: 11.5 }, build: "lod0", channel: "drag" });
      const first = await (await server.handler.fetch(new Request(`http://127.0.0.1:4175/api/runs/${dragged.id}`))).json() as any;
      assert.equal(first.status, "cancelled");
      assert.deepEqual([skeleton.status, skeleton.build, skeleton.totals.executed], ["done", ["structure"], 1]);
      assert.deepEqual([released.status, released.totals.executed, released.totals.reused], ["done", 5, 1]);
      assert.ok(server.pool.status().killed >= 1);
      console.log(`birch after a height edit: skeleton ${skeleton.seconds} s, then LOD0 ${released.seconds} s (load ${(await readFile("/proc/loadavg", "utf8").catch(() => "?")).split(" ").slice(0, 3).join(" ")})`);
    } finally { again.restore(); }
  } finally {
    await server.close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("a preview's structure, bark and palette edits, accepted, are what the kit builds from the saved manifest", { skip, timeout: 1_500_000 }, async () => {
  const scratch = await mkdtemp(path.join(os.tmpdir(), "recipe-server-accept-"));
  const server = await serve(scratch, "first");
  try {
    // A foliage edit is not in the set: the component build keeps the trunk fitted to the unedited crown (#139), the
    // kit refits it, so the two differ (docs/recipe-server.md#previews-and-the-kit).
    const set = { height: 2.4, "bark.tint": "#5a4a3c", "grow.sun": "#9ab34d" };
    const preview = await server.run({ recipe: "greyhaven-trees", piece: "sapling", set, build: "lod0" });
    assert.equal(preview.status, "done", JSON.stringify(preview.error));
    const accepted = await server.post("/api/recipes/greyhaven-trees/accept", { piece: "sapling", set });
    assert.equal(accepted.saved, true);
    // The kit build's own run of the saved manifest (scripts/build-greyhaven-trees.ts, schema 1), cold.
    server.installed.restore();
    const saved = validateTreesManifest(JSON.parse(await readFile(path.join(server.root, "assets/recipes/greyhaven-trees.json"), "utf8")));
    const species = treeSpecies(saved, ["sapling"]).sapling;
    const work = path.join(scratch, "kit");
    const script = await readBlenderRecipeSource("greyhaven_trees.py"), lod = await readBlenderRecipeSource("nature_lod.py");
    const barks = await importTreeBarkSources(work);
    const [bark, barkNormal] = [new Uint8Array(await resolveAssetObject(work, barks.bark)), new Uint8Array(await resolveAssetObject(work, barks.barkNormal))];
    const { glb } = await runBlenderRecipe(work, {
      workspace: path.join(work, "sapling.default"),
      files: { "greyhaven_trees.py": script.bytes, "nature_lod.py": lod.bytes, "bark.png": bark, "bark-normal.png": barkNormal, "species.json": species.bytes },
      spec: createTreeSpec({
        piece: "sapling", level: 0, scriptSha256: script.sha256, lodSha256: lod.sha256, barkSha256: sha256Bytes(bark), barkNormalSha256: sha256Bytes(barkNormal),
        speciesSha256: species.sha256, blenderVersion: script.blenderVersion,
      }),
    });
    assert.equal(preview.outputs["assembly.lod0"].sha256, glb.sha256);
  } finally {
    await server.close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("the warm oak preview builds the same baked LOD0 as the kit and shares its wood across levels", { skip, timeout: 1_500_000 }, async () => {
  const scratch = await mkdtemp(path.join(os.tmpdir(), "recipe-server-simulated-"));
  const server = await serve(scratch, "off");
  try {
    const request = { recipe: "greyhaven-trees", piece: "oak", set: { height: 11.5 } };
    const preview = await server.run({ ...request, build: "lod0" });
    assert.equal(preview.status, "done", JSON.stringify(preview.error));
    assert.deepEqual(Object.keys(preview.outputs), ["lod0"]);
    assert.deepEqual(preview.blender.map((step: BlenderStep) => step.mode), Array(5).fill("warm"));
    const response = await server.handler.fetch(new Request(`http://127.0.0.1:4175${preview.outputs.lod0.url}`));
    assert.equal(response.status, 200);
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.equal(sha256Bytes(bytes), preview.outputs.lod0.sha256);

    const levels = await server.run(request);
    assert.equal(levels.status, "done", JSON.stringify(levels.error));
    assert.deepEqual(Object.keys(levels.outputs), ["lod0", "lod1", "lod2"]);
    assert.equal(levels.outputs.lod0.sha256, preview.outputs.lod0.sha256);
    assert.deepEqual(levels.totals, { executed: 2, reused: 1, preserved: 0 });
    assert.equal(levels.blender.length, 2, "only the newly requested levels ran Blender");

    const saved = await server.post("/api/recipes/greyhaven-trees/accept", request);
    assert.equal(saved.saved, true);
    const manifest = JSON.parse(await readFile(path.join(server.root, "assets/recipes/greyhaven-trees.json"), "utf8"));
    server.installed.restore();
    const outDir = path.join(scratch, "kit");
    const kit = await buildGreyhavenTrees({ outDir, manifest, pieces: ["oak"], individuals: [1] });
    // The explicit seasonal workflow still delivers its shared high-to-low bake.
    const asset = kit.descriptor.assets[0]!;
    assert.ok(asset.growth.seasons >= 10 && asset.growth.internodes > 500 && asset.growth.scars > 0, `${asset.key}: grown ${JSON.stringify(asset.growth)}`);
    const wood = asset.highToLow;
    assert.equal(wood.material, `${TREE_WOOD_MATERIAL}.${asset.key.split(".").at(-1)}`);
    assert.deepEqual([wood.maps.texCoord, wood.maps.normalMapSpace, wood.maps.normal, wood.maps.occlusion], [1, "object", 256, 256]);
    assert.ok(wood.source.triangles > 50 * wood.levels[0].woodTriangles, `${asset.key}: the source is far denser than its game wood`);
    assert.deepEqual(wood.levels.map((level: any) => level.variant), ["default", "lod1", "lod2"]);
    const kitLevel = await readFile(path.join(outDir, "pieces", "oak.default.glb"));
    assert.ok(Buffer.compare(bytes, kitLevel) === 0, `the warm preview (${sha256Bytes(bytes)}) matches the kit's finished LOD0 before KTX2 (${sha256Bytes(kitLevel)})`);
  } finally {
    await server.close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("a beech height drag can be cancelled and the next preview reuses only matching builds", { skip, timeout: 1_500_000 }, async () => {
  const scratch = await mkdtemp(path.join(os.tmpdir(), "recipe-server-beech-"));
  const server = await serve(scratch, "off");
  try {
    const request = { recipe: "greyhaven-trees", piece: "beech", individual: 2, build: ["lod1", "lod2"], channel: "drag" };
    const initial = await server.run(request);
    assert.equal(initial.status, "done", JSON.stringify(initial.error));
    assert.deepEqual(Object.keys(initial.outputs), ["lod1", "lod2"]);
    assert.equal(initial.blender.length, 6);

    const edited = { ...request, set: { height: 15.5 }, build: ["lod2"] };
    const dragged = await server.post("/api/runs", edited);
    const deadline = performance.now() + 10_000;
    while (!server.pool.status().busy && performance.now() < deadline) {
      await Bun.sleep(20);
    }
    assert.ok(server.pool.status().busy, "the height edit reached warm Blender");
    const restored = await server.run(request);
    const cancelled = await (await server.handler.fetch(new Request(`http://127.0.0.1:4175/api/runs/${dragged.id}`))).json() as any;
    assert.equal(cancelled.status, "cancelled");
    assert.ok(server.pool.status().killed >= 1);
    assert.equal(restored.status, "done", JSON.stringify(restored.error));
    assert.deepEqual(restored.outputs, initial.outputs);
    assert.deepEqual(restored.totals, { executed: 0, reused: 2, preserved: 0 });
    assert.deepEqual(restored.blender, []);

    const rebuilt = await server.run(edited);
    assert.equal(rebuilt.status, "done", JSON.stringify(rebuilt.error));
    assert.deepEqual(Object.keys(rebuilt.outputs), ["lod2"]);
    assert.equal(rebuilt.blender.length, 5, "a new height rebuilt the wood and requested level");
    assert.notEqual(rebuilt.outputs.lod2.sha256, initial.outputs.lod2.sha256);
  } finally {
    await server.close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("a recipe whose bytes depend on its process runs cold after its first check, and says why", { skip, timeout: 600_000 }, async () => {
  const scratch = await mkdtemp(path.join(os.tmpdir(), "recipe-server-cold-"));
  const pool = await new WarmBlender({ workers: 1 }).start();
  const installed = installWarmBlender(pool, { check: "first" });
  try {
    const source = await readFile(path.join(import.meta.dir, "process_id.py"));
    const steps: BlenderStep[] = [];
    for (const n of [1, 2]) {
      const workspace = path.join(scratch, String(n));
      await mkdir(workspace, { recursive: true });
      await writeFile(path.join(workspace, "process_id.py"), source);
      const spec = blenderScriptSpec({
        assetId: `fixture.process-id.${n}`, inputs: { script: { path: "process_id.py", sha256: sha256Bytes(source) } },
        blenderVersion: (await readBlenderRecipeSource("greyhaven_trees.py")).blenderVersion, arguments: { n }, output: "out.txt",
      });
      await writeFile(path.join(workspace, "asset.json"), `${canonicalJson(spec)}\n`);
      await withBlenderSteps(steps, undefined, () => generateAsset(path.join(workspace, "asset.json")));
    }
    assert.deepEqual(steps.map((step) => [step.recipe, step.mode]), [["process_id.py", "cold"], ["process_id.py", "cold"]]);
    assert.match(steps[0]!.reason!, /^the warm output \([0-9a-f]{64}\) differs from the cold output \([0-9a-f]{64}\)$/);
    assert.equal(steps[1]!.reason, steps[0]!.reason);
    assert.deepEqual([...installed.verdicts.values()].map((verdict) => [verdict.recipe, verdict.verdict]), [["process_id.py", "cold"]]);
    assert.equal(pool.status().runs, 2, "the probe and the one warm run of the check; the second run did not use the warm Blender");
  } finally {
    installed.restore();
    await pool.close();
    await rm(scratch, { recursive: true, force: true });
  }
});
