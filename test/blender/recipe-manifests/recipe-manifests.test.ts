// Recipe parameter manifests through Blender (#1042, docs/recipe-manifests.md): part of each kit built from its
// manifest, rebuilt into the same directory unchanged (every run reused, the same tar) and with one species edited (that
// species' runs executed, every other run reused, its objects unchanged). Runs are counted, never timed. The recipe also
// refuses a piece input it does not read, of another version or for another piece. test/recipe-manifest.test.ts checks
// the same isolation over every run of both kits without Blender. Skips unless ASSET_TOOLING_BLENDER names the pinned
// Blender (with BLENDER_TESTS=1); it needs the hydrated bark, its normal map and the fir twig atlas (suite.json).
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import test from "node:test";
import { resolveAssetObject } from "../../../src/asset-store.ts";
import { readBlenderRecipeSource } from "../../../src/blender-recipe-source.ts";
import { canonicalJson } from "../../../src/canonical.ts";
import { runBlenderRecipe } from "../../../src/blender-recipe-run.ts";
import { sha256Bytes } from "../../../src/hash.ts";
import { buildGreyhavenTrees, createTreeSpec, importTreeBarkSources, readTreesManifest, treeSpecies } from "../../../scripts/build-greyhaven-trees.ts";
import { buildGreyhavenPines } from "../../../scripts/build-greyhaven-pines.ts";

const skip = process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to the pinned Blender and BLENDER_TESTS=1";
const manifest = async (kit: "trees" | "pines") => JSON.parse(await readFile(new URL(`../../../assets/recipes/greyhaven-${kit}.json`, import.meta.url), "utf8"));
const runsOf = (runs: string[], piece: string) => runs.filter((run) => run.replace(/^greyhaven-\w+\.kit\./, "").replace(/(-\d)?#.*$/, "") === piece);

test("an unchanged manifest reuses every run and rebuilds the same tar; a species edit reruns only that species", { skip, timeout: 1_100_000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "recipe-manifests-trees-"));
  try {
    const subset = { backend: "authored" as const, pieces: ["sapling", "dead-oak"] as const, individuals: [1] };
    // Three levels and the octahedral impostor (#1060) per tree.
    const cold = await buildGreyhavenTrees({ outDir: root, ...subset });
    assert.deepEqual([cold.runs.executed.length, cold.runs.reused.length], [8, 0]);
    const again = await buildGreyhavenTrees({ outDir: root, ...subset });
    assert.deepEqual([again.runs.executed.length, again.runs.reused.length], [0, 8], "an unchanged manifest runs nothing");
    assert.equal(again.tarSha256, cold.tarSha256, "and packs the same bytes");
    assert.deepEqual(again.lineage.recipe.species, cold.lineage.recipe.species);

    const edited = await manifest("trees");
    edited.pieces.sapling.params["grow.cards"] = 110;
    const recut = await buildGreyhavenTrees({ outDir: root, ...subset, manifest: edited });
    assert.deepEqual(recut.runs.executed, ["greyhaven-trees.kit.sapling#default", "greyhaven-trees.kit.sapling#lod1", "greyhaven-trees.kit.sapling#lod2", "greyhaven-trees.kit.sapling#impostor"]);
    assert.deepEqual(recut.runs.reused, ["greyhaven-trees.kit.dead-oak#default", "greyhaven-trees.kit.dead-oak#lod1", "greyhaven-trees.kit.dead-oak#lod2", "greyhaven-trees.kit.dead-oak#impostor"]);
    assert.notEqual(recut.tarSha256, cold.tarSha256);
    assert.equal(recut.lineage.recipe.species["dead-oak"], cold.lineage.recipe.species["dead-oak"]);
    assert.notEqual(recut.lineage.recipe.species.sapling, cold.lineage.recipe.species.sapling);
    // As the descriptor is written (canonical JSON): a reused run's observations come back from the cache as JSON, -0 as 0.
    const asset = (build: typeof cold, key: string) => canonicalJson(build.descriptor.assets.find((entry: { key: string }) => entry.key === key) as never);
    assert.equal(asset(recut, "greyhaven-trees.kit.dead-oak"), asset(cold, "greyhaven-trees.kit.dead-oak"), "the snag is the same tree");
    assert.ok(recut.lineage.observations["greyhaven-trees.kit.sapling#default"].cardsGrown < cold.lineage.observations["greyhaven-trees.kit.sapling#default"].cardsGrown);

    // A build parameter (#1060): the impostor's view size rebakes the impostor alone; the recipe's species input is unchanged.
    edited.pieces.sapling.params["impostor.cell"] = 32;
    const rebaked = await buildGreyhavenTrees({ outDir: root, ...subset, manifest: edited });
    assert.deepEqual(rebaked.runs.executed, ["greyhaven-trees.kit.sapling#impostor"]);
    assert.equal(rebaked.runs.reused.length, 7);
    assert.equal(rebaked.lineage.recipe.species.sapling, recut.lineage.recipe.species.sapling);
    assert.equal(rebaked.descriptor.assets.find((entry: { key: string }) => entry.key === "greyhaven-trees.kit.sapling").impostor.frameSize, 32);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the pines: an edit to the litter reruns its two runs and reuses the snag's nine and its three impostors", { skip, timeout: 1_100_000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "recipe-manifests-pines-"));
  try {
    const pieces = ["pine-dead", "needle-litter"] as const;
    const cold = await buildGreyhavenPines({ outDir: root, pieces });
    assert.deepEqual([cold.runs.executed.length, cold.runs.reused.length], [14, 0]);
    const edited = await manifest("pines");
    edited.pieces["needle-litter"].params["litter.quads"] = 12;
    const recut = await buildGreyhavenPines({ outDir: root, pieces, manifest: edited });
    assert.deepEqual(recut.runs.executed, ["greyhaven-pines.kit.needle-litter#default", "greyhaven-pines.kit.needle-litter#lod1"]);
    assert.deepEqual(runsOf(recut.runs.reused, "pine-dead").length, 12);
    assert.equal(recut.lineage.observations["greyhaven-pines.kit.needle-litter#default"].litterQuads, 12);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the recipe refuses a piece input it does not read, of another version or for another piece", { skip, timeout: 300_000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "recipe-manifests-refuse-"));
  try {
    const script = await readBlenderRecipeSource("greyhaven_trees.py"), lod = await readBlenderRecipeSource("nature_lod.py");
    const barks = await importTreeBarkSources(root);
    const [bark, barkNormal] = [new Uint8Array(await resolveAssetObject(root, barks.bark)), new Uint8Array(await resolveAssetObject(root, barks.barkNormal))];
    const snag = JSON.parse(new TextDecoder().decode(treeSpecies(await readTreesManifest(), ["dead-oak"])["dead-oak"].bytes));
    const attempt = async (name: string, species: unknown) => {
      const bytes = new TextEncoder().encode(`${JSON.stringify(species)}\n`);
      return runBlenderRecipe(root, {
        workspace: path.join(root, name), files: { "greyhaven_trees.py": script.bytes, "nature_lod.py": lod.bytes, "bark.png": bark, "bark-normal.png": barkNormal, "species.json": bytes },
        spec: createTreeSpec({
          piece: "dead-oak", level: 1, scriptSha256: script.sha256, lodSha256: lod.sha256, barkSha256: sha256Bytes(bark), barkNormalSha256: sha256Bytes(barkNormal),
          speciesSha256: sha256Bytes(bytes), blenderVersion: script.blenderVersion,
        }),
      });
    };
    await assert.rejects(attempt("unread", { ...snag, params: { ...snag.params, "grow.cards": 100 } }), /grow\.cards is not read by the recipe/);
    await assert.rejects(attempt("version", { ...snag, version: 2 }), /manifest version 2; this recipe builds version 1/);
    await assert.rejects(attempt("piece", { ...snag, piece: "oak" }), /the species input is 'oak', the run builds 'dead-oak'/);
    await assert.rejects(attempt("type", { ...snag, params: { ...snag.params, "limbs.count": 4.5 } }), /'limbs\.count' is 4\.5, not an integer/);
    const { glb } = await attempt("valid", snag);
    assert.match(glb.sha256, /^[0-9a-f]{64}$/, "the resolved piece itself builds");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
