// Raid Defense forest tiles (#133, docs/raid-forest.md): the scripted recipe reuses the Zoo tree family to build four
// stage tiles of one 1 m forest cell. They stand on the ground at the tile centre, fit the tile, stay untextured and
// within the kit budget, carry the measured descriptor, and replay to the same tar. The build skips unless
// ASSET_TOOLING_BLENDER names a Blender (the hosted blender-script job).
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, verifyAssetBundle } from "../../../src/asset-bundle.js";
import {
  RAID_FOREST_DESCRIPTOR_SCHEMA, RAID_FOREST_KEY, RAID_FOREST_RELEASE, RAID_FOREST_STAGES, RAID_FOREST_TILE, buildRaidForest, createRaidForestAssetSpec,
} from "../../../scripts/build-raid-forest.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

test("the raid-forest spec runs the recipe with one stage and the Zoo recipe as its declared input", () => {
  const spec = createRaidForestAssetSpec({ stage: "thinned", scriptSha256: "a".repeat(64), zooSha256: "b".repeat(64), blenderVersion: "5.3.0" });
  assert.equal(spec.assetId, "raid.forest.thinned");
  assert.deepEqual(spec.parameters, { blenderVersion: "5.3.0", arguments: { schemaVersion: 1, stage: "thinned" } });
  assert.deepEqual(Object.keys(spec.inputs).sort(), ["script", "zoo"]);
  assert.deepEqual(RAID_FOREST_STAGES, ["stocked", "thinned", "depleted", "regrowing"], "stable stage IDs");
  assert.equal(RAID_FOREST_RELEASE, "raid-forest", "one rolling release, never numbered");
  assert.ok(KIT_BUDGETS[RAID_FOREST_RELEASE], "the release declares a budget");
});

test("the raid-forest recipe builds four grounded, tile-sized, untextured stage tiles that replay to the same tar", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 600_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "raid-forest-"));
  const replayDir = await mkdtemp(path.join(os.tmpdir(), "raid-forest-replay-"));
  try {
    const built = await buildRaidForest({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual(manifest.assets.map((entry) => `${entry.key}/${entry.variant}`).sort(), RAID_FOREST_STAGES.map((stage) => `${RAID_FOREST_KEY}/${stage}`).sort());

    for (const [stage, document] of Object.entries(built.documents)) {
      const root = document.getRoot();
      assert.equal(root.listTextures().length, 0, `${stage} has no textures`);
      assert.equal(root.listSkins().length + root.listAnimations().length, 0, `${stage} has no skins or animations`);
      for (const material of root.listMaterials()) assert.equal(material.getAlphaMode(), "OPAQUE", `${stage} ${material.getName()} is opaque`);
    }

    const d = built.descriptor;
    assert.equal(d.schema, RAID_FOREST_DESCRIPTOR_SCHEMA);
    assert.equal(d.stateAuthority, "consumer", "the tiles hold no forest state");
    const stage = (id: string) => d.stages.find((s) => s.stage === id)!;
    for (const s of d.stages) {
      assert.equal(s.bounds.min[1], 0, `${s.stage} stands on y = 0`);
      for (const k of [0, 2]) assert.ok(s.bounds.min[k] >= -0.5 && s.bounds.max[k] <= 0.5, `${s.stage} stays inside its tile`);
      assert.ok(s.visual.width <= RAID_FOREST_TILE.width && s.visual.depth <= RAID_FOREST_TILE.depth, `${s.stage} fits one tile`);
      assert.ok(s.triangles <= 2_000, `${s.stage} has ${s.triangles} triangles`);
    }
    // Stocked stands tallest, thinned keeps its back trees, regrowing saplings stand over the stumps, depleted is stumps only.
    assert.equal(stage("thinned").visual.height, stage("stocked").visual.height, "thinned keeps the tallest trees");
    assert.ok(stage("stocked").visual.height > 0.85 && stage("stocked").visual.height < 1.2, "stocked is a full stand at the Zoo scale");
    assert.ok(stage("depleted").visual.height < 0.2, "depleted is stumps only");
    assert.ok(stage("regrowing").visual.height > 0.3 && stage("regrowing").visual.height < 0.6, "regrowing saplings stand between");
    assert.deepEqual(stage("stocked").piece, { trees: 4, stumps: 0, saplings: 0 });
    assert.ok(!stage("depleted").materials.some((name: string) => /leaf|pine/.test(name)), "nothing green is left on a depleted tile");
    assert.ok(stage("regrowing").materials.includes("zoo-stump-cut-old") && stage("depleted").materials.includes("zoo-stump-cut"), "felled stumps are fresh, regrowing ones weathered");

    const attachment = manifest.assets.find((entry) => entry.variant === "stocked")!.attachments?.[0];
    assert.ok(attachment, "the descriptor is attached to the bundle");
    assert.deepEqual(JSON.parse(await readFile(path.join(built.bundleDir, attachment.path), "utf8")), JSON.parse(JSON.stringify(d)));
    assert.deepEqual(kitBudgetViolations(await kitCost(built.bundleDir), KIT_BUDGETS[RAID_FOREST_RELEASE]!), []);

    const replay = await buildRaidForest({ outDir: replayDir });
    assert.equal(replay.tarSha256, built.tarSha256, "an independent rebuild packs the same tar");
  } finally {
    await rm(outDir, { recursive: true, force: true });
    await rm(replayDir, { recursive: true, force: true });
  }
});
