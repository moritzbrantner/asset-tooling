// The Ranger clothing kit (docs/ranger-clothing.md, #846): the recipe builds a verified gltf-resources-v1 bundle of every
// Ranger piece on both generic bodies' rig, with the bodies' morph targets, the two shared materials, no outfit skin, the
// body regions each piece hides, and the kit's budget. The build skips unless ASSET_TOOLING_BLENDER names Blender 5.2.2.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { BODY_REGIONS, bodyRegionNode } from "../../../src/humanoid-body-regions.js";
import { FEMALE_VARIETY_MORPH_TARGETS, VARIETY_BODY_TARGETS } from "../../../src/male-variety.js";
import {
  RANGER_CLOTHING_DESCRIPTOR_ATTACHMENT, RANGER_CLOTHING_JOINT_COUNT, RANGER_CLOTHING_MATERIALS, RANGER_CLOTHING_PIECES, RANGER_CLOTHING_RELEASE,
  buildRangerClothing, dyedAtlas, rangerClothingKey,
} from "../../../scripts/build-ranger-clothing.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

test("every piece names a slot and hides only body regions; together they cover the body below the neck", () => {
  assert.equal(RANGER_CLOTHING_RELEASE, "ranger-clothing", "one rolling release, never numbered");
  const regions = new Set<string>(BODY_REGIONS.map(({ id }) => id));
  for (const piece of RANGER_CLOTHING_PIECES) for (const region of piece.hides) assert.ok(regions.has(region), `${piece.id}: ${region}`);
  const covered = new Set(RANGER_CLOTHING_PIECES.flatMap((piece) => [...piece.hides]));
  assert.deepEqual([...regions].filter((region) => !covered.has(region)).sort(), ["hands", "neck"], "the full outfit shows only the hands and neck");
  assert.equal(new Set(RANGER_CLOTHING_PIECES.map(({ slot }) => slot)).size, RANGER_CLOTHING_PIECES.length, "one piece per slot");
});

test("the dyed atlas turns green texels neutral and keeps everything else", () => {
  // Two texels: a painted green and a brown leather.
  const pixels = Uint8Array.from([60, 110, 40, 255, 120, 70, 40, 255]);
  const { mask, atlas, factor } = dyedAtlas({ width: 2, height: 1, pixels });
  assert.deepEqual([...mask], [1, 0]);
  assert.equal(atlas.pixels[0], atlas.pixels[1]);
  assert.equal(atlas.pixels[1], atlas.pixels[2]);
  assert.deepEqual([...atlas.pixels.slice(4)], [120, 70, 40, 255]);
  assert.ok(factor[1] > factor[0] && factor[1] > factor[2], `the default dye is green: ${factor}`);
});

test("the recipe builds a verified kit of every piece on both bodies", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to Blender 5.2.2 (snap Blender: TMPDIR under $HOME)", timeout: 1_500_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "ranger-clothing-"));
  try {
    const built = await buildRangerClothing({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual([...new Set(manifest.assets.map((entry) => entry.key))].sort(), RANGER_CLOTHING_PIECES.map(({ id }) => rangerClothingKey(id)).sort());
    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, rangerClothingKey(RANGER_CLOTHING_PIECES[0].id), "male", RANGER_CLOTHING_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    assert.deepEqual(descriptor.regions, BODY_REGIONS.map(({ id }) => bodyRegionNode(id)));
    for (const piece of descriptor.pieces) {
      assert.deepEqual(piece.variants.map((variant: { variant: string }) => variant.variant), ["male", "female"]);
      for (const region of piece.hides) assert.ok(descriptor.regions.includes(region), `${piece.id} hides ${region}`);
    }
    for (const [key, document] of built.documents) {
      const figure = key.split("/")[1]!;
      const skins = document.getRoot().listSkins();
      assert.equal(skins.length, 1, `${key}: one skin`);
      assert.equal(skins[0]!.listJoints().length, RANGER_CLOTHING_JOINT_COUNT, `${key}: the 65-joint rig`);
      const materials = document.getRoot().listMaterials().map((material) => material.getName());
      assert.ok(materials.every((name) => (Object.values(RANGER_CLOTHING_MATERIALS) as string[]).includes(name)), `${key}: ${materials}`);
      for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
        assert.ok(primitive.getAttribute("COLOR_0"), `${key}: COLOR_0`);
        const targets = mesh.getExtras().targetNames as string[] | undefined;
        const expected = figure === "female" ? FEMALE_VARIETY_MORPH_TARGETS : VARIETY_BODY_TARGETS;
        assert.ok(targets && expected.filter((name) => VARIETY_BODY_TARGETS.includes(name)).every((name) => targets.includes(name)), `${key}: the body's build and physique targets`);
      }
    }
    // The tunic's green cloth is dyeable; the boots stay leather.
    const tunic = built.documents.get("tunic/male")!.getRoot().listMaterials().map((material) => material.getName());
    assert.ok(tunic.includes(RANGER_CLOTHING_MATERIALS.dyed));
    const budget = KIT_BUDGETS[RANGER_CLOTHING_RELEASE];
    assert.ok(budget, "the release declares a budget");
    assert.deepEqual(kitBudgetViolations(await kitCost(built.bundleDir), budget), []);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
