// Siege's tower kit (docs/siege-tower.md): the recipe builds a verified gltf-resources-v1 bundle of every piece on one
// atlas, inside its triangle ceilings, whose parts meet where a game puts them together. The build skips unless
// ASSET_TOOLING_BLENDER names a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { TOWER_CLIPS, TOWER_DESCRIPTOR_ATTACHMENT, TOWER_MATERIAL, TOWER_PIECES, TOWER_PIECE_NAMES, TOWER_RELEASE, buildSiegeTower, createTowerSpec, towerKey } from "../../../scripts/build-siege-tower.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

test("a tower spec runs the packaged recipe for exactly one piece and level", () => {
  const input = (name: string) => ({ path: `${name}.py`, sha256: "a".repeat(64) });
  const spec = createTowerSpec({ piece: "person.stormer", level: 1, inputs: { script: input("siege_tower") }, blenderVersion: "5.2.2" });
  assert.deepEqual(spec.parameters, { blenderVersion: "5.2.2", arguments: { schemaVersion: 1, piece: "person.stormer", level: 1 } });
  assert.equal(spec.assetId, "siege-tower.person.stormer");
});

test("the recipe builds a verified kit on one atlas whose party moves every limb", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 1_500_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "siege-tower-"));
  try {
    const built = await buildSiegeTower({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual([...new Set(manifest.assets.map((entry) => entry.key))].sort(), TOWER_PIECE_NAMES.map(towerKey).sort());

    // One opaque material on two pages, inside the cost limit.
    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".ktx2")).length, 2);
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual(cost.materials, [TOWER_MATERIAL]);
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[TOWER_RELEASE]!), []);
    for (const [piece, document] of Object.entries(built.documents)) {
      for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
        assert.ok(primitive.getAttribute("COLOR_0"), `${piece} carries its occlusion in COLOR_0`);
        const uv = primitive.getAttribute("TEXCOORD_0")!;
        assert.ok(uv.getMinNormalized([]).every((value) => value >= 0) && uv.getMaxNormalized([]).every((value) => value <= 1), `${piece} stays on the atlas`);
      }
    }

    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, towerKey(TOWER_PIECE_NAMES[0]!), "default", TOWER_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    const byKey = Object.fromEntries(descriptor.assets.map((asset: any) => [asset.key, asset]));
    for (const piece of TOWER_PIECE_NAMES) assert.equal(byKey[towerKey(piece)].lods.levels.length, TOWER_PIECES[piece]!.length, `${piece} has all its levels`);
    {
      const piece = "person.stormer", asset = byKey[towerKey(piece)];
      const animations = built.documents[`${piece}/default`]!.getRoot().listAnimations();
      assert.deepEqual(animations.map((animation) => animation.getName()).sort(), [...TOWER_CLIPS].sort(), `${piece}'s clips`);
      // A clip that leaves a joint out would keep the pose of the clip before.
      const joints = (animation: (typeof animations)[number]) => [...new Set(animation.listChannels().filter((channel) => channel.getTargetPath() === "rotation").map((channel) => channel.getTargetNode()!.getName()))].sort();
      for (const animation of animations) assert.deepEqual(joints(animation), [...asset.limbs].sort(), `${piece} ${animation.getName()} moves every limb`);
      const far = built.documents[`${piece}/lod1`]!.getRoot().listNodes().map((node) => node.getName());
      for (const limb of asset.limbs) assert.ok(far.includes(limb), `${piece} lod1 has its ${limb}`);
    }
    // Storeys and hides are stretched from 1 m, the bridge hangs from its hinge, the tower stands on its wheels.
    const bounds = (piece: string) => byKey[towerKey(piece)].bounds;
    for (const piece of TOWER_PIECE_NAMES.filter((name) => /storey|hides/.test(name))) assert.ok(bounds(piece).min[1] >= -0.05 && bounds(piece).max[1] <= 1.06 && bounds(piece).max[1] >= 0.95, `${piece} is a storey high: ${bounds(piece).min[1]} to ${bounds(piece).max[1]}`);
    assert.ok(Math.abs(bounds("tower.wheel").min[1] + 0.5) < 0.02 && Math.abs(bounds("tower.wheel").max[1] - 0.5) < 0.02, "a wheel is 1 m high about its axle");
    assert.ok(bounds("tower.bridge").min[0] > -0.15 && bounds("tower.bridge").max[0] > 3.2, "the bridge lies ahead of its hinge");
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
