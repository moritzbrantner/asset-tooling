// The recipe server (#1067, docs/recipe-server.md) without Blender: the warm Blender's protocol on a stand-in Blender
// (test/fixtures/fake-blender.js), the backend's identity with the cold one, the per-recipe check and its fallback,
// cancellation, the request and manifest validation with JSON paths, the origin check, the listings, a whole run of
// the field-path family (pure TypeScript) and a saved manifest that builds the kit the edit describes. The same warm
// Blender on real recipes, against cold Blender: test/blender/recipe-server.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { connect } from "node:net";
import { waitForBusyWorker } from "./warm-blender-helpers.ts";
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { BLENDER_SCRIPT_BACKEND } from "../src/blender-script-backend.ts";
import { blenderScriptSpec } from "../src/blender-script-spec.ts";
import { WarmBlender, blenderScriptRequest, installWarmBlender, withBlenderSteps, type BlenderStep } from "../src/blender-warm.ts";
import { canonicalJson } from "../src/canonical.ts";
import { generateAsset } from "../src/core.ts";
import { sha256Bytes } from "../src/hash.ts";
import { resolveRecipePiece } from "../src/recipe-manifest.ts";
import { greyhavenTreeRuns, validateTreesManifest } from "../scripts/build-greyhaven-trees.ts";
import { RECIPE_FAMILIES, formatManifest, recipeServer, stageClosure } from "../scripts/recipe-server.ts";

const REPOSITORY = path.join(import.meta.dir, "..");
const FAKE_BLENDER = path.join(import.meta.dir, "fixtures", "fake-blender.js");
const ORIGIN = "http://127.0.0.1:4175";
const skip = process.platform === "win32";

/** A Blender spec whose recipe is `source`, written into a fresh workspace under `root`. */
async function fakeSpec(root: string, name: string, source: string, args: Record<string, unknown> = {}) {
  const workspace = path.join(root, name);
  await mkdir(workspace, { recursive: true });
  await writeFile(path.join(workspace, "recipe.py"), source);
  await writeFile(path.join(workspace, "piece.json"), "{}\n");
  const spec = blenderScriptSpec({
    assetId: `fake.${name}`, blenderVersion: "5.2.2", arguments: args, output: "out.glb",
    inputs: { script: { path: "recipe.py", sha256: sha256Bytes(source) }, piece: { path: "piece.json", sha256: sha256Bytes("{}\n") } },
  });
  const specPath = path.join(workspace, "asset.json");
  await writeFile(specPath, `${canonicalJson(spec)}\n`);
  return specPath;
}

describe.skipIf(skip)("warm Blender (stand-in)", () => {
  let scratch = "", blender: string | undefined;
  beforeAll(async () => {
    scratch = await mkdtemp(path.join(tmpdir(), "warm-blender-"));
    blender = process.env.ASSET_TOOLING_BLENDER;
    process.env.ASSET_TOOLING_BLENDER = FAKE_BLENDER;
  });
  afterAll(async () => {
    if (blender === undefined) delete process.env.ASSET_TOOLING_BLENDER;
    else process.env.ASSET_TOOLING_BLENDER = blender;
    await rm(scratch, { recursive: true, force: true });
  });

  test("a warm run has the cold run's request, cache key, output and receipt", async () => {
    const coldGenerate = BLENDER_SCRIPT_BACKEND.generate;
    const cold = await generateAsset(await fakeSpec(path.join(scratch, "cold"), "piece", "def generate(): pass\n", { piece: "oak", level: 0 }));
    const warm = await new WarmBlender({ workers: 1 }).start();
    const installed = installWarmBlender(warm, { check: "off" });
    try {
      const steps: BlenderStep[] = [];
      const hot = await withBlenderSteps(steps, undefined, async () => generateAsset(await fakeSpec(path.join(scratch, "warm"), "piece", "def generate(): pass\n", { piece: "oak", level: 0 })));
      expect(hot.cache.key).toBe(cold.cache.key);
      expect(hot.outputSha256).toBe(cold.outputSha256);
      expect(hot.receipt).toEqual(cold.receipt);
      expect(steps.map((step) => [step.recipe, step.mode])).toEqual([["recipe.py", "warm"]]);
      expect(warm.status()).toMatchObject({ workers: 1, ready: 1, runs: 2 });
    } finally {
      installed.restore();
      await warm.close();
    }
    // Restored: the backend launches Blender cold again.
    expect(BLENDER_SCRIPT_BACKEND.generate).toBe(coldGenerate);
  });

  test("the request is the cold backend's, field for field", async () => {
    const specPath = await fakeSpec(path.join(scratch, "request"), "piece", "def generate(): pass\n", { schemaVersion: 1 });
    const { readAssetSpec } = await import("../src/schema.ts");
    expect(blenderScriptRequest(await readAssetSpec(specPath))).toEqual({
      blenderVersion: "5.2.2", scriptPath: "recipe.py", scriptSha256: sha256Bytes("def generate(): pass\n"), arguments: { schemaVersion: 1 },
      inputArtifacts: { piece: { path: "piece.json", sha256: sha256Bytes("{}\n") }, script: { path: "recipe.py", sha256: sha256Bytes("def generate(): pass\n") } },
      inputs: { piece: "piece.json" },
    });
  });

  test("each recipe's first run is checked against cold; a recipe that differs runs cold from then on and says why", async () => {
    const warm = await new WarmBlender({ workers: 1 }).start();
    const installed = installWarmBlender(warm, { check: "first" });
    try {
      const steps: BlenderStep[] = [];
      const run = (name: string, source: string, args: Record<string, unknown>) => withBlenderSteps(steps, undefined, async () => generateAsset(await fakeSpec(path.join(scratch, "check"), name, source, args)));
      await run("same-1", "# same\n", { component: "structure", n: 1 });
      await run("same-2", "# same\n", { component: "structure", n: 2 });
      await run("same-3", "# same\n", { component: "foliage", n: 3 });
      await run("differs-1", "# WARM_DIFFERS\n", { n: 1 });
      await run("differs-2", "# WARM_DIFFERS\n", { n: 2 });
      expect(steps.map((step) => [step.recipe, step.mode])).toEqual([
        ["recipe.py#structure", "checked"], ["recipe.py#structure", "warm"], ["recipe.py#foliage", "checked"], ["recipe.py", "cold"], ["recipe.py", "cold"],
      ]);
      expect(steps[3]!.reason).toMatch(/^the warm output \([0-9a-f]{64}\) differs from the cold output \([0-9a-f]{64}\)$/);
      expect(steps[4]!.reason).toBe(steps[3]!.reason!);
      // The cold run is the authority: what came back is the cold output.
      for (const name of ["differs-1", "differs-2"]) expect(await readFile(path.join(scratch, "check", name, "out.glb"), "utf8")).not.toEndWith(":warm\n");
      expect([...installed.verdicts.values()].map((v) => [v.recipe, v.verdict])).toEqual([["recipe.py#structure", "warm"], ["recipe.py#foliage", "warm"], ["recipe.py", "cold"]]);
    } finally {
      installed.restore();
      await warm.close();
    }
  });

  test("a cancelled run kills its process, which is replaced; a crash fails only its run", async () => {
    const warm = await new WarmBlender({ workers: 2 }).start();
    const installed = installWarmBlender(warm, { check: "off" });
    try {
      const controller = new AbortController();
      const slow = withBlenderSteps([], controller.signal, async () => generateAsset(await fakeSpec(path.join(scratch, "cancel"), "slow", "# SLEEP\n")));
      const started = performance.now();
      await waitForBusyWorker(warm);
      controller.abort();
      await expect(slow).rejects.toThrow(/cancelled: the warm Blender running it was stopped/);
      expect(performance.now() - started).toBeLessThan(4000);
      expect(warm.status().killed).toBe(1);
      const after = await generateAsset(await fakeSpec(path.join(scratch, "cancel"), "after", "# after\n"));
      expect(after.cache.status).toBe("miss");
      await expect(generateAsset(await fakeSpec(path.join(scratch, "crash"), "crash", "# CRASH\n"))).rejects.toThrow(/warm Blender exited/);
      await expect(generateAsset(await fakeSpec(path.join(scratch, "fail"), "fail", "# FAIL\n"))).rejects.toThrow(/process adapter failed with exit code 1: the recipe failed/);
      expect((await generateAsset(await fakeSpec(path.join(scratch, "crash"), "again", "# again\n"))).cache.status).toBe("miss");
      expect(warm.status().started).toBeGreaterThanOrEqual(4);
    } finally {
      installed.restore();
      await warm.close();
    }
  });

  test("a Blender that cannot start fails to start, naming it", async () => {
    const missing = path.join(scratch, "no-blender");
    await expect(new WarmBlender({ executable: missing, workers: 1 }).start()).rejects.toThrow(`the warm Blender could not start (${missing})`);
  });

  test("the wrapper that takes the GPU lease for each Blender is refused (#1278)", () => {
    expect(() => new WarmBlender({ executable: path.resolve("scripts/blender-heavy.sh") })).toThrow(/cannot run through .*blender-heavy\.sh.*heavy --gpu/);
  });

  test("a connection without a worker's token is dropped", async () => {
    const warm = await new WarmBlender({ workers: 1 }).start();
    try {
      const closed = await new Promise<boolean>((resolve) => {
        const socket = connect(warm.port, "127.0.0.1", () => socket.write(`${JSON.stringify({ protocol: "asset-tooling-warm-blender-v1", token: "guess" })}\n`));
        socket.on("close", () => resolve(true));
        socket.on("data", () => resolve(false));
      });
      expect(closed).toBe(true);
      expect(warm.status()).toMatchObject({ workers: 1, ready: 1 });
    } finally {
      await warm.close();
    }
  });
});

describe("recipe server", () => {
  let scratch = "", root = "", handler: ReturnType<typeof recipeServer>;
  beforeAll(async () => {
    scratch = await mkdtemp(path.join(tmpdir(), "recipe-server-"));
    // A repository of its own, so saving writes nothing in this checkout.
    root = path.join(scratch, "repository");
    await mkdir(path.join(root, "assets", "recipes"), { recursive: true });
    for (const family of RECIPE_FAMILIES) await writeFile(path.join(root, family.manifest), await readFile(path.join(REPOSITORY, family.manifest)));
    handler = recipeServer({ root, work: path.join(scratch, "work") });
  });
  afterAll(async () => { await rm(scratch, { recursive: true, force: true }); });
  const call = async (pathname: string, init: RequestInit = {}) => {
    const response = await handler.fetch(new Request(`${ORIGIN}${pathname}`, init));
    const text = await response.text();
    let body: any = text;
    try { body = JSON.parse(text); } catch { /* text */ }
    return { status: response.status, body };
  };
  const post = (pathname: string, body: unknown, headers: Record<string, string> = {}) => call(pathname, { method: "POST", headers, body: JSON.stringify(body) });

  test("lists the recipes with manifests, their parameters and the registered operations", async () => {
    const { body } = await call("/api/recipes");
    expect(body.recipes.map((r: any) => [r.recipe, r.target])).toEqual([
      ["greyhaven-trees", "piece"], ["greyhaven-pines", "piece"], ["outpost-house", "variant"], ["fence-wall", "variant"], ["field-path", "variant"],
    ]);
    expect(body.recipes[0].pieces).toContain("oak");
    expect(body.recipes[0].builds).toHaveProperty("structure");
    const trees = (await call("/api/recipes/greyhaven-trees")).body;
    expect(trees.schema).toBe("recipe-parameters-v1");
    expect(trees.components.map((c: any) => [c.id, c.stages])).toEqual([
      ["structure", ["structure"]], ["bark", ["bark.lod0", "bark.lod1", "bark.lod2"]], ["foliage", ["foliage"]], ["assembly", ["assembly.lod0", "assembly.lod1", "assembly.lod2"]],
    ]);
    expect(trees.seedGroups.map((g: any) => g.id)).toEqual(["structure", "foliage", "palette"]);
    expect(trees.pieces.oak.parameters.find((p: any) => p.key === "grow.cards")).toMatchObject({ kind: "integer", component: "foliage" });
    const house = (await call("/api/recipes/outpost-house")).body;
    expect(Object.keys(house.variants)).toContain("long-house");
    expect(house.server.components.map((c: any) => c.id)).toEqual(["plan", "modules", "materials", "far", "assemblies"]);
    const { body: operations } = await call("/api/operations");
    const ids = operations.operations.map((o: any) => `${o.id}@${o.version}`);
    for (const id of ["mesh.high-to-low.source@1", "mesh.high-to-low.simplify@1", "mesh.high-to-low.bake@1", "recipe.outpost-house.plan@1", "recipe.field-path.tile@1"]) expect(ids).toContain(id);
    expect(operations.operations.length).toBeGreaterThan(100);
    for (const operation of operations.operations) expect(operation.parameterSchema).toBeObject();
    expect((await call("/api/recipes/nothing")).status).toBe(404);
  });

  test("only the server's own page changes anything", async () => {
    for (const origin of ["https://example.com", "http://127.0.0.1:4176", "http://localhost:4175", "null"]) {
      expect((await post("/api/runs", { recipe: "field-path" }, { origin })).status).toBe(403);
      expect((await call("/api/recipes/field-path/manifest", { method: "PUT", headers: { origin }, body: "{}" })).status).toBe(403);
      expect((await post("/api/recipes/field-path/accept", {}, { origin })).status).toBe(403);
    }
    expect((await call("/api/recipes", { headers: { origin: "https://example.com" } })).status).toBe(200);
    expect(handler.runs.size).toBe(0);
  });

  test("a run request is checked before it runs, naming the JSON path", async () => {
    const refused = async (body: unknown) => {
      const response = await post("/api/runs", body);
      expect(response.status).toBe(400);
      return [response.body.path, response.body.reason];
    };
    expect(await refused({ recipe: "greyhaven-trees", piece: "oak", colour: 1 })).toEqual(["$.request.colour", "is not a field of a run request"]);
    expect(await refused({ recipe: "greyhaven-trees", piece: "maple" })).toEqual(["$.request.piece", "'maple' is not one of oak, oak-young, beech, beech-young, birch, alder, dead-oak, sapling"]);
    expect(await refused({ recipe: "greyhaven-trees", piece: "oak", set: { "grow.cards": 0 } })).toEqual(["$.request.set['grow.cards']", "0 is below the minimum 1"]);
    expect(await refused({ recipe: "greyhaven-trees", piece: "dead-oak", seeds: { structure: 1 } }))
      .toEqual(["$.request.seeds", "seed groups need a component build; dead-oak is a bare piece, which builds whole"]);
    expect(await refused({ recipe: "greyhaven-trees", piece: "dead-oak", build: "structure" }))
      .toEqual(["$.request.build", "greyhaven-trees dead-oak has no 'structure' build; it has lod0, all"]);
    expect(await refused({ recipe: "greyhaven-trees", piece: "dead-oak", build: ["lod3"] })).toEqual(["$.request.build", "'lod3' is not a stage of greyhaven-trees dead-oak: lod0, lod1, lod2"]);
    expect(await refused({ recipe: "field-path", variant: "farm-track", build: ["tile.2222"] }))
      .toEqual(["$.request.build", expect.stringMatching(/^'tile\.2222' is not a stage of field-path farm-track: tile\.0000, tile\.0001, /)]);
    expect(await refused({ recipe: "field-path", variant: "farm-track", set: { "path.width": "wide" } })).toEqual(["$.request.set.path.width", "must be a number"]);
    expect(await refused({ recipe: "field-path", pin: { run: "r999", components: ["tiles"] } })).toEqual(["$.request.pin.run", "run 'r999' is not a finished component build this server kept"]);
    expect((await post("/api/runs", { recipe: "maple" })).status).toBe(404);
    expect(handler.runs.size).toBe(0);
  });

  test("a build names the stages it needs and every stage they read", async () => {
    const stages = [
      { id: "structure" }, { id: "bark.lod0", inputs: { structure: "structure" } }, { id: "bark.lod1", inputs: { structure: "structure" } },
      { id: "foliage", inputs: { structure: "structure", bark: ["bark.lod0", "bark.lod1"] } }, { id: "assembly.lod0", inputs: { foliage: "foliage", bark: "bark.lod0" } },
      { id: "assembly.lod1", inputs: { foliage: "foliage", bark: "bark.lod1" } },
    ] as never[];
    expect(stageClosure(stages, ["structure"]).map((s: any) => s.id)).toEqual(["structure"]);
    expect(stageClosure(stages, ["assembly.lod0"]).map((s: any) => s.id)).toEqual(["structure", "bark.lod0", "bark.lod1", "foliage", "assembly.lod0"]);
  });

  test("runs a variant through the component builds, reuses, pins and serves the outputs", async () => {
    const tiles = await post("/api/runs?wait=1", { recipe: "field-path", variant: "farm-track", build: "lod0" });
    expect(tiles.status).toBe(200);
    expect(tiles.body).toMatchObject({ status: "done", totals: { executed: 16, reused: 0 } });
    expect(tiles.body.build).toHaveLength(16);
    const tile = tiles.body.outputs["tile.0101"];
    expect(tile.kind).toBe("image");
    const served = await handler.fetch(new Request(`${ORIGIN}${tile.url}`));
    expect(served.headers.get("content-type")).toBe(tile.mediaType);
    expect(sha256Bytes(new Uint8Array(await served.arrayBuffer()))).toBe(tile.sha256);

    // Everything: the tiles are reused, the atlas and the previews run.
    const all = await post("/api/runs?wait=1", { recipe: "field-path", variant: "farm-track" });
    expect(all.body.totals).toMatchObject({ executed: Object.keys(all.body.outputs).length - 16, reused: 16 });
    // An edit with the tiles pinned from the first run: the pins are checked against the edit, which changes them.
    const pinned = await post("/api/runs?wait=1", { recipe: "field-path", variant: "farm-track", set: { "path.width": 0.3 }, pin: { run: tiles.body.id, components: ["tile.0101"] } });
    expect(pinned.body.status).toBe("failed");
    expect(pinned.body.error.error).toMatch(/cannot preserve component 'tile\.0101': this build changes its parameters/);
    const kept = await post("/api/runs?wait=1", { recipe: "field-path", variant: "farm-track", pin: { run: tiles.body.id, components: ["tile.0101", "tile.0000"] } });
    expect(kept.body.stages.filter((s: any) => s.status === "preserved").map((s: any) => s.id)).toEqual(["tile.0000", "tile.0101"]);
  });

  test("a run on a channel cancels the channel's earlier runs, and a queued run can be cancelled", async () => {
    const first = await post("/api/runs", { recipe: "field-path", variant: "meadow-path", set: { "path.width": 0.31 }, channel: "drag" });
    const second = await post("/api/runs", { recipe: "field-path", variant: "meadow-path", set: { "path.width": 0.32 }, channel: "drag" });
    const third = await post("/api/runs", { recipe: "field-path", variant: "meadow-path", set: { "path.width": 0.33 } });
    const cancelled = await post(`/api/runs/${third.body.id}/cancel`, {});
    expect(cancelled.body.status).toBe("cancelled");
    await handler.idle();
    const status = async (id: string) => (await call(`/api/runs/${id}`)).body.status;
    expect([await status(first.body.id), await status(second.body.id), await status(third.body.id)]).toEqual(["cancelled", "done", "cancelled"]);
    expect((await call(`/api/runs/${third.body.id}?wait=1`)).body.totals).toBeUndefined();
  });

  test("a manifest is saved only when it validates, and an unchanged one is left as it is", async () => {
    const file = path.join(root, "assets/recipes/fence-wall.json");
    const committed = await readFile(file, "utf8");
    const manifest = JSON.parse(committed);
    const invalid = structuredClone(manifest);
    invalid.variants["rail-fence"].params.rails = 9;
    const refused = await call("/api/recipes/fence-wall/manifest", { method: "PUT", body: JSON.stringify(invalid) });
    expect(refused.status).toBe(400);
    expect(refused.body.path).toBe("$.variants.rail-fence.params.rails");
    expect(await readFile(file, "utf8")).toBe(committed);
    const unchanged = await call("/api/recipes/fence-wall/manifest", { method: "PUT", body: JSON.stringify(manifest) });
    expect(unchanged.body).toMatchObject({ saved: false, manifest: "assets/recipes/fence-wall.json", rebuild: "bun scripts/build-fence-wall.ts --out <dir>" });
    expect(await readFile(file, "utf8")).toBe(committed);
    const edited = structuredClone(manifest);
    edited.variants["rail-fence"].params.rails = 3;
    const saved = await call("/api/recipes/fence-wall/manifest", { method: "PUT", body: JSON.stringify(edited) });
    expect(saved.body.saved).toBe(true);
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual(edited);
    expect((await call("/api/recipes/fence-wall/manifest", { method: "PUT", body: "{" })).body).toEqual({ error: "$: the body must be JSON", path: "$", reason: "the body must be JSON" });
  });

  test("an accepted edit is saved into its piece, and the saved manifest builds the kit the edit describes", async () => {
    const file = path.join(root, "assets/recipes/greyhaven-trees.json");
    const before = validateTreesManifest(JSON.parse(await readFile(file, "utf8")));
    const set = { "grow.cards": 160, "grow.sun": "#9ab34d", height: 2.4 };
    const refused = await post("/api/recipes/greyhaven-trees/accept", { piece: "sapling", set: { "grow.cards": 0 } });
    expect([refused.status, refused.body.path]).toEqual([400, "$.pieces.sapling.params['grow.cards']"]);
    const accepted = await post("/api/recipes/greyhaven-trees/accept", { piece: "sapling", set });
    expect(accepted.body).toMatchObject({ saved: true, rebuild: "bun scripts/build-greyhaven-trees.ts --out <dir>" });
    const saved = validateTreesManifest(JSON.parse(await readFile(file, "utf8")));
    expect(resolveRecipePiece(saved, "sapling")).toEqual(resolveRecipePiece(before, "sapling", { set }));
    // The kit build's runs from the saved file are the runs of the edited manifest: the same specs, so the same cache
    // keys and bytes. Every other piece keeps its runs.
    const hashes = {
      scriptSha256: "a".repeat(64), lodSha256: "b".repeat(64), barkSha256: "c".repeat(64), barkNormalSha256: "d".repeat(64),
      mtree: { wheel: "1".repeat(64), adapter: "2".repeat(64) }, mtreeTree: { archive: "3".repeat(64), adapter: "4".repeat(64) },
    };
    const edited = structuredClone(before);
    edited.pieces.sapling!.params = { ...edited.pieces.sapling!.params, ...set };
    const specs = (manifest: typeof before) => greyhavenTreeRuns(manifest, hashes, "5.2.2").map((run) => `${run.key}#${run.variant}:${sha256Bytes(canonicalJson(run.spec))}`);
    expect(specs(saved)).toEqual(specs(edited));
    const changed = specs(saved).filter((spec, index) => spec !== specs(before)[index]);
    expect(changed.length).toBe(9);
    expect(changed.every((spec) => spec.startsWith("greyhaven-trees.kit.sapling"))).toBe(true);
  });

  test("a family's recipe sources are read again once one changes on disk", async () => {
    const { fenceWallSources } = await import("../scripts/fence-wall-components.ts");
    const first = await fenceWallSources();
    expect(await fenceWallSources()).toBe(first);
    const recipe = path.join(REPOSITORY, "adapters/blender/fence_wall.py");
    const { atime, mtime } = await stat(recipe);
    try {
      await utimes(recipe, atime, new Date(mtime.getTime() + 1000));
      const again = await fenceWallSources();
      expect(again).not.toBe(first);
      expect(again.recipe.sha256).toBe(first.recipe.sha256);
    } finally {
      await utimes(recipe, atime, mtime);
    }
  });

  test("the manifests come back as the repository writes them", async () => {
    for (const family of RECIPE_FAMILIES) {
      // A Windows checkout may end its lines with CRLF; the repository's own are LF.
      const text = (await readFile(path.join(REPOSITORY, family.manifest), "utf8")).replace(/\r\n/g, "\n");
      // JSON has no 1.0: a value written so comes back as 1, the same number.
      expect(formatManifest(JSON.parse(text))).toBe(text.replace(/(-?\d+)\.0\b/g, "$1"));
    }
  });
});
