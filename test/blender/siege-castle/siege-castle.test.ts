// The Siege castle kit (docs/siege-castle.md): two baked atlases split into one asset per piece, each piece the size of the
// bodies its descriptor states. The build skips unless ASSET_TOOLING_BLENDER names a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { buildSiegeCastle, createSiegeSpec, SIEGE_DESCRIPTOR_ATTACHMENT, SIEGE_MATERIALS, SIEGE_RELEASE, SIEGE_TRIANGLE_BUDGET, siegeKey } from "../../../scripts/build-siege-castle.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

const STONES = ["limestone", "sandstone", "brick", "granite"];
const BLOCKS = ["stretcher", "header", "half", "loop", "merlon", "voussoir-8", "voussoir-10", "voussoir-12", "arch", "fragment"];
const ROOFS = ["roof-r8", "roof-r10", "roof-r12", "roof-s2", "roof-s3", "roof-bay", "fragment"];
const TIMBER = ["door", "deck-r8", "deck-r10", "deck-r12", "deck-s2", "deck-s3", "deck-s4", "deck-s5", "fragment"];
const REST = ["granite.boulder", "trebuchet.frame", "trebuchet.arm", "trebuchet.chest", "trebuchet.pouch", "standard.pole", "standard.cloth"];

test("a siege castle spec runs the recipe for one atlas with its three helper sources", () => {
  const sha = "a".repeat(64);
  const spec = createSiegeSpec({ atlas: "stone", scriptSha256: sha, inputSha256: { common: sha, highlow: sha, lodbake: sha }, blenderVersion: "5.2.2" });
  assert.deepEqual(spec.parameters, { blenderVersion: "5.2.2", arguments: { schemaVersion: 1, atlas: "stone", edge: 2048, source: null } });
  assert.deepEqual(Object.keys(spec.inputs).sort(), ["common", "highlow", "lodbake", "script"]);
  assert.equal(SIEGE_RELEASE, "siege-castle", "one rolling release, never numbered");
});

test("the recipe builds a verified kit whose pieces are the bodies they stand for", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 2_400_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "siege-castle-"));
  try {
    const built = await buildSiegeCastle({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    const parts = new Set(manifest.assets.map((entry) => entry.key.slice(siegeKey("").length).replace(/\.\d+$/, "")));
    const expected = [...STONES.flatMap((s) => BLOCKS.map((b) => `${s}.${b}`)), ...["tile", "slate"].flatMap((c) => ROOFS.map((r) => `${c}.${r}`)), ...TIMBER.map((t) => `timber.${t}`), ...REST];
    assert.deepEqual([...parts].sort(), expected.sort());

    // Two materials of three maps each, stored once as KTX2, one draw a piece, inside the cost limit.
    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".png")).length, 0);
    assert.equal(resources.filter((name) => name.endsWith(".ktx2")).length, 6);
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual([...cost.materials].sort(), Object.values(SIEGE_MATERIALS).sort());
    assert.equal(cost.maxima.drawCalls, 1);
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[SIEGE_RELEASE]!), []);

    for (const [piece, document] of Object.entries(built.documents)) {
      const [material, ...others] = document.getRoot().listMaterials();
      assert.equal(others.length, 0, `${piece} has one material`);
      assert.equal(material!.getExtras().normalMapSpace, "object", `${piece} declares its object-space normals`);
      for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
        assert.ok(primitive.getAttribute("COLOR_0"), `${piece} has COLOR_0`);
        assert.ok(primitive.getAttribute("TEXCOORD_0"), `${piece} has UVs`);
        assert.equal(primitive.getAttribute("TANGENT"), null, `${piece} needs no tangents`);
      }
    }

    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, manifest.assets[0]!.key, "default", SIEGE_DESCRIPTOR_ATTACHMENT).catch(() =>
      readAssetBundleAttachment(built.bundleDir, manifest, siegeKey(built.descriptor.assets[0]!.role), "default", SIEGE_DESCRIPTOR_ATTACHMENT))).toString("utf8"));
    assert.equal(descriptor.assets.length, manifest.assets.length);
    for (const asset of descriptor.assets) {
      const budget = asset.part === "arch" ? SIEGE_TRIANGLE_BUDGET.arch : asset.part.startsWith("trebuchet") || asset.part.startsWith("standard") ? SIEGE_TRIANGLE_BUDGET.engine
        : asset.class === "roof" ? SIEGE_TRIANGLE_BUDGET.roof : SIEGE_TRIANGLE_BUDGET.block;
      assert.ok(asset.triangles <= budget, `${asset.key}: ${asset.triangles} triangles`);
      assert.ok(asset.collisionProxies?.length || asset.collisionSphere || asset.collision === "none", `${asset.key} declares its collision`);
      if (!["stone", "timber"].includes(asset.class) || asset.part.startsWith("standard")) continue;
      // A block fills its body and does not stick out of it, or it would show through its neighbours.
      for (const k of [0, 1, 2]) {
        const lo = Math.min(...asset.collisionProxies.map((box: any) => box.center[k] - box.size[k] / 2)), hi = Math.max(...asset.collisionProxies.map((box: any) => box.center[k] + box.size[k] / 2));
        const tapers = asset.part.startsWith("voussoir") && k === 0 ? 0.26 : 0;
        assert.ok(asset.bounds.min[k] > lo - 0.012 - tapers && asset.bounds.max[k] < hi + 0.012 + tapers, `${asset.key} stays inside its body along ${"xyz"[k]}`);
        assert.ok(asset.bounds.min[k] < lo + 0.05 && asset.bounds.max[k] > hi - 0.05, `${asset.key} fills its body along ${"xyz"[k]}`);
      }
    }
    const mass = (role: string) => descriptor.assets.find((asset: any) => asset.role === role).mass;
    assert.equal(mass("granite.stretcher.0"), 1123.2);
    assert.ok(mass("brick.stretcher.0") < mass("sandstone.stretcher.0") && mass("sandstone.stretcher.0") < mass("limestone.stretcher.0"));

    // Every bake met its source nearly everywhere.
    for (const atlas of Object.values(descriptor.materials) as any[]) for (const bake of atlas.bakes) {
      const texels = bake.size ** 2 * bake.coverage;
      assert.ok(bake.misses.normal < 0.02 * texels, `${bake.group}: ${bake.misses.normal} of ${Math.round(texels)} texels missed the source`);
      assert.ok(bake.source > 20 * bake.triangles, `${bake.group}: the source is many times the game mesh`);
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
