// The surface-detail release (#1007, docs/surface-detail.md) built end to end: a verified gltf-resources-v1 bundle of
// eight swatches whose normal is a 512 px KTX2 UASTC detail map, the descriptor beside the tar and as an attachment,
// the cost budget, and a byte-identical rebuild. It needs KTX-Software's `ktx`, not Blender; like the other kit suites it
// runs in its own CI job (BLENDER_TESTS=1), so ordinary `bun test` skips it.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { ktx2Size } from "../../../scripts/pack-downloads.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";
import { SURFACE_DETAIL_DESCRIPTOR_ATTACHMENT, SURFACE_DETAIL_DESCRIPTOR_FILE, buildSurfaceDetail } from "../../../scripts/build-surface-detail.ts";
import { DETAIL_MAPS, DETAIL_MAP_TABLE, SURFACE_DETAIL_RELEASE, detailMapKey } from "../../../src/surface-detail.ts";

const ktx = process.env.ASSET_TOOLING_KTX ?? "ktx";
const skip = process.env.BLENDER_TESTS !== "1" ? "runs in its own CI suite (BLENDER_TESTS=1)"
  : !Bun.which(ktx) ? "requires KTX-Software's ktx CLI (ASSET_TOOLING_KTX or ktx on PATH)" : false;

test("the surface-detail release builds eight tiling detail normals, within budget, byte-identically twice", { skip, timeout: 600_000 }, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "surface-detail-"));
  const rebuildDir = await mkdtemp(path.join(os.tmpdir(), "surface-detail-rebuild-"));
  try {
    const built = await buildSurfaceDetail({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual(manifest.assets.map((entry) => entry.key).sort(), DETAIL_MAPS.map(detailMapKey).sort());

    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, detailMapKey(DETAIL_MAPS[0]), "default", SURFACE_DETAIL_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    assert.deepEqual(JSON.parse(await readFile(path.join(outDir, SURFACE_DETAIL_DESCRIPTOR_FILE), "utf8")), descriptor, "the descriptor beside the tar is the attachment");
    assert.deepEqual(descriptor.maps.map((row: any) => [row.map, row.tileMetres, row.strength]), DETAIL_MAPS.map((map) => [map, DETAIL_MAP_TABLE[map].tileMetres, DETAIL_MAP_TABLE[map].strength]));

    for (const entry of manifest.assets) {
      const gltf = JSON.parse(await readFile(path.join(built.bundleDir, entry.path), "utf8"));
      assert.equal(gltf.materials.length, 1);
      const normal = gltf.textures[gltf.materials[0].normalTexture.index];
      const uri = gltf.images[normal.extensions.KHR_texture_basisu.source].uri;
      const size = ktx2Size(new Uint8Array(await readFile(path.resolve(path.dirname(path.join(built.bundleDir, entry.path)), uri))));
      assert.deepEqual([size.width, size.height], [512, 512], `${entry.key}'s detail map is 512 px`);
    }
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[SURFACE_DETAIL_RELEASE]!), []);

    const rebuilt = await buildSurfaceDetail({ outDir: rebuildDir });
    assert.equal(rebuilt.tarSha256, built.tarSha256, "two builds give identical tars");
  } finally {
    await rm(outDir, { recursive: true, force: true });
    await rm(rebuildDir, { recursive: true, force: true });
  }
});
