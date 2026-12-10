// Woodland-edge bushes (docs/woodland-bushes.md, #532): the recipe builds a verified gltf-resources-v1 bundle of twelve
// pieces on one leaf atlas, each with a footprint-centred frame, LODs that at least halve, and collision declared absent.
// The build skips unless ASSET_TOOLING_BLENDER names a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { readBlenderRecipeSource } from "../../../src/blender-recipe-source.js";
import { buildKitPart, documentBounds } from "../../../src/kit-bundle.js";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import {
  WOODLAND_BUSHES_DESCRIPTOR_ATTACHMENT, WOODLAND_BUSHES_RELEASE, WOODLAND_BUSH_IMPOSTOR, WOODLAND_BUSH_IMPOSTOR_DISTANCE, WOODLAND_BUSH_KINDS, WOODLAND_BUSH_LOD_DISTANCES,
  WOODLAND_BUSH_PIECES, WOODLAND_BUSH_TRIANGLES, buildWoodlandBushes, createWoodlandBushSpec, resolveWoodlandBushRecipe, validateWoodlandBushRecipe,
} from "../../../scripts/build-woodland-bushes.ts";
import { OCTAHEDRAL_IMPOSTOR_SCHEMA } from "../../../src/impostor.js";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

test("the bush spec runs the packaged recipe for exactly one piece", () => {
  const spec = createWoodlandBushSpec({ kind: "holly", variant: 2, scriptSha256: "a".repeat(64), bushSha256: "b".repeat(64), blenderVersion: "5.2.2" });
  assert.deepEqual(spec.parameters, { blenderVersion: "5.2.2", arguments: { schemaVersion: 1, kind: "holly", variant: 2 } });
  assert.equal(spec.assetId, "woodland-bushes.kit.holly-2");
  assert.equal(WOODLAND_BUSHES_RELEASE, "woodland-bushes", "one rolling release, never numbered");
  assert.equal(WOODLAND_BUSH_PIECES.length, WOODLAND_BUSH_KINDS.length * 2);
});

test("growth settings resolve stable seeds and reject malformed or out-of-range edits", () => {
  const baseline = resolveWoodlandBushRecipe();
  const edited = resolveWoodlandBushRecipe({ seedOffset: 19, spreadMultiplier: 1.24 });
  assert.deepEqual(baseline.pieces[0], { key: "woodland-bushes.kit.hazel-1", seed: 5321, spreadMultiplier: 1 });
  assert.deepEqual(edited.pieces, baseline.pieces.map(({ key, seed }) => ({ key, seed: seed + 19, spreadMultiplier: 1.24 })));
  assert.deepEqual(validateWoodlandBushRecipe(JSON.parse(JSON.stringify(edited))), edited);
  for (const settings of [null, [], { seedOffset: 10001 }, { seedOffset: 0.5 }, { seedOffset: null },
    { spreadMultiplier: 1.36 }, { spreadMultiplier: Infinity }, { spreadMultiplier: null }, { colour: 1 }]) {
    assert.throws(() => resolveWoodlandBushRecipe(settings));
  }
  assert.throws(() => validateWoodlandBushRecipe({ ...edited, pieces: edited.pieces.slice(1) }), /all twelve pieces/);
  assert.throws(() => validateWoodlandBushRecipe({ ...edited, pieces: [...edited.pieces].reverse() }), /expected recipe piece/);
  assert.throws(() => validateWoodlandBushRecipe({ ...edited, pieces: edited.pieces.map((piece) => ({ ...piece, seed: 99999 })) }), /seed must be an integer/);
});

test("Blender preserves the default and replays seed and spread as geometry edits", {
  skip: process.env.BLENDER_TESTS === "1" && process.env.ASSET_TOOLING_BLENDER ? false : "set BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER",
  timeout: 240_000,
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "woodland-bush-growth-"));
  try {
    const source = await readBlenderRecipeSource("woodland_bushes.py");
    const bush = await readBlenderRecipeSource("nature_bush.py");
    async function buildPiece(directory: string, growth?: { seed: number; spreadMultiplier: number }) {
      return buildKitPart(root, {
        workspace: path.join(root, directory),
        files: { "woodland_bushes.py": source.bytes, "nature_bush.py": bush.bytes },
        spec: createWoodlandBushSpec({ kind: "hazel", variant: 1, scriptSha256: source.sha256, bushSha256: bush.sha256,
          blenderVersion: source.blenderVersion, ...(growth ? { growth } : {}) }),
      });
    }
    const baseline = await buildPiece("baseline");
    const defaultRecipe = resolveWoodlandBushRecipe();
    const resolvedDefault = await buildPiece("resolved-default", defaultRecipe.pieces[0]);
    const reseeded = await buildPiece("reseeded", resolveWoodlandBushRecipe({ seedOffset: 19 }).pieces[0]);
    const editedRecipe = resolveWoodlandBushRecipe({ seedOffset: 19, spreadMultiplier: 1.24 });
    const edited = await buildPiece("edited", editedRecipe.pieces[0]);
    const replayRecipe = validateWoodlandBushRecipe(JSON.parse(JSON.stringify(editedRecipe)));
    const replay = await buildPiece("replay", replayRecipe.pieces[0]);
    assert.equal(baseline.asset.sha256, resolvedDefault.asset.sha256);
    assert.notEqual(baseline.asset.sha256, reseeded.asset.sha256);
    assert.notEqual(reseeded.asset.sha256, edited.asset.sha256);
    assert.equal(edited.asset.sha256, replay.asset.sha256);

    function dimensions(part: typeof baseline) {
      const { min, max } = documentBounds(part.document);
      return max.map((value, axis) => value - min[axis]!);
    }
    const unedited = dimensions(reseeded);
    const wider = dimensions(edited);
    for (const axis of [0, 2]) assert.ok(Math.abs(wider[axis]! / unedited[axis]! - 1.24) < 1e-4);
    assert.ok(Math.abs(wider[1]! - unedited[1]!) < 1e-4);
    assert.ok(Math.abs(wider[1]! - 1.7) < 1e-4);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the recipe builds a verified kit on one atlas within its limits", {
  skip: process.env.BLENDER_TESTS === "1" && process.env.ASSET_TOOLING_BLENDER ? false : "set BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER", timeout: 1_800_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "woodland-bushes-"));
  try {
    const built = await buildWoodlandBushes({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual(manifest.assets.map((entry) => `${entry.key}#${entry.variant}`).sort(),
      WOODLAND_BUSH_PIECES.flatMap(({ key }) => ["default", "lod1", "lod2", "impostor"].map((variant) => `${key}#${variant}`)).sort());

    // One cut-out atlas plus one untextured core, and each piece's impostor atlas (albedo, normal and depth,
    // translucency), KTX2 and stored once, inside the kit's cost limit.
    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".png")).length, 0);
    assert.equal(resources.filter((name) => name.endsWith(".ktx2")).length, 1 + 3 * WOODLAND_BUSH_PIECES.length);
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual(cost.materials, ["Leaves_Bush_Woodland", "Leaves_Core_Woodland", WOODLAND_BUSH_IMPOSTOR.material]);
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[WOODLAND_BUSHES_RELEASE]!), []);

    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, WOODLAND_BUSH_PIECES[0]!.key, "default", WOODLAND_BUSHES_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    assert.equal(descriptor.assets.length, WOODLAND_BUSH_PIECES.length);
    for (const asset of descriptor.assets) {
      assert.equal(asset.collision, "none", `${asset.key}: walk-through foliage declares no collision`);
      assert.ok(Math.abs(asset.bounds.min[1]) < 1e-3, `${asset.key} stands on the ground`);
      for (const axis of [0, 2]) assert.ok(Math.abs(asset.bounds.min[axis] + asset.bounds.max[axis]) < 1e-3, `${asset.key} is centred on its footprint`);
      const [lod0, lod1, lod2, impostor] = asset.lods.levels;
      assert.ok(lod0.triangles <= WOODLAND_BUSH_TRIANGLES, `${asset.key}: ${lod0.triangles} triangles`);
      assert.ok(lod1.triangles * 2 <= lod0.triangles, `${asset.key}: lod1 ${lod1.triangles} is at most half of ${lod0.triangles}`);
      assert.ok(lod2.triangles * 2 <= lod1.triangles, `${asset.key}: lod2 ${lod2.triangles} is at most half of ${lod1.triangles}`);
      // The switch distances are the same for every size of bush; past the plain hull, the octahedral impostor (#1060).
      assert.deepEqual(asset.lods.levels.map((level: any) => level.referenceMaxDistance), [...WOODLAND_BUSH_LOD_DISTANCES, WOODLAND_BUSH_IMPOSTOR_DISTANCE, null]);
      const tan = Math.tan(30 * Math.PI / 180);
      assert.ok(Math.abs(asset.lods.boundingSphere.radius / (lod1.minScreenSize * tan) - 180) < 2, `${asset.key}: lod1 ends about 180 m away`);
      assert.deepEqual([impostor.variant, impostor.triangles, impostor.minScreenSize], ["impostor", 8, 0]);
      assert.equal(asset.impostor.schema, OCTAHEDRAL_IMPOSTOR_SCHEMA);
      assert.deepEqual([asset.impostor.layout, asset.impostor.frames, asset.impostor.frameSize, asset.impostor.atlasSize], ["hemi-octahedral", 16, 16, 256]);
      assert.ok(asset.impostor.radius >= asset.lods.boundingSphere.radius * 0.5 && asset.impostor.radius <= asset.lods.boundingSphere.radius * 1.05, `${asset.key}: the impostor's sphere holds the bush`);
    }
    assert.ok(new Set(descriptor.assets.map((asset: any) => asset.footprint.height)).size >= 4, "the kinds differ in height");
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
