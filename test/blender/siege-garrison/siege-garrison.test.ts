// Siege's garrison kit (docs/siege-garrison.md): the recipe builds a verified gltf-resources-v1 bundle of every piece on one
// atlas, inside its triangle ceilings, whose people carry every clip on every limb. The build skips unless
// ASSET_TOOLING_BLENDER names a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { GARRISON_CLIPS, GARRISON_DESCRIPTOR_ATTACHMENT, GARRISON_MATERIAL, GARRISON_PEOPLE, GARRISON_PIECES, GARRISON_PIECE_NAMES, GARRISON_RELEASE, buildSiegeGarrison, createGarrisonSpec, garrisonKey } from "../../../scripts/build-siege-garrison.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

test("a garrison spec runs the packaged recipe for exactly one piece and level", () => {
  const input = (name: string) => ({ path: `${name}.py`, sha256: "a".repeat(64) });
  const spec = createGarrisonSpec({ piece: "person.archer", level: 1, inputs: { script: input("siege_garrison") }, blenderVersion: "5.2.2" });
  assert.deepEqual(spec.parameters, { blenderVersion: "5.2.2", arguments: { schemaVersion: 1, piece: "person.archer", level: 1 } });
  assert.equal(spec.assetId, "siege-garrison.person.archer");
});

test("the recipe builds a verified kit on one atlas whose people move every limb", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 1_500_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "siege-garrison-"));
  try {
    const built = await buildSiegeGarrison({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual([...new Set(manifest.assets.map((entry) => entry.key))].sort(), GARRISON_PIECE_NAMES.map(garrisonKey).sort());

    // One opaque material on two pages, inside the cost limit.
    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".ktx2")).length, 2);
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual(cost.materials, [GARRISON_MATERIAL]);
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[GARRISON_RELEASE]!), []);
    for (const [piece, document] of Object.entries(built.documents)) {
      for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
        assert.ok(primitive.getAttribute("COLOR_0"), `${piece} carries its occlusion in COLOR_0`);
        const uv = primitive.getAttribute("TEXCOORD_0")!;
        assert.ok(uv.getMinNormalized([]).every((value) => value >= 0) && uv.getMaxNormalized([]).every((value) => value <= 1), `${piece} stays on the atlas`);
      }
    }

    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, garrisonKey(GARRISON_PIECE_NAMES[0]!), "default", GARRISON_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    const byKey = Object.fromEntries(descriptor.assets.map((asset: any) => [asset.key, asset]));
    for (const piece of GARRISON_PIECE_NAMES) assert.equal(byKey[garrisonKey(piece)].lods.levels.length, GARRISON_PIECES[piece]!.length, `${piece} has all its levels`);
    for (const who of GARRISON_PEOPLE) {
      const piece = `person.${who}`, asset = byKey[garrisonKey(piece)];
      const animations = built.documents[`${piece}/default`]!.getRoot().listAnimations();
      assert.deepEqual(animations.map((animation) => animation.getName()).sort(), [...GARRISON_CLIPS].sort(), `${piece}'s clips`);
      // A clip that leaves a joint out would keep the pose of the clip before.
      const joints = (animation: (typeof animations)[number]) => [...new Set(animation.listChannels().filter((channel) => channel.getTargetPath() === "rotation").map((channel) => channel.getTargetNode()!.getName()))].sort();
      for (const animation of animations) assert.deepEqual(joints(animation), [...asset.limbs].sort(), `${piece} ${animation.getName()} moves every limb`);
      const far = built.documents[`${piece}/lod1`]!.getRoot().listNodes().map((node) => node.getName());
      for (const limb of asset.limbs) assert.ok(far.includes(limb), `${piece} lod1 has its ${limb}`);
    }
    // An engine on its deck and a covered crew stand on the ground they are put on.
    for (const piece of ["thrower.base", "barricade"]) assert.ok(Math.abs(byKey[garrisonKey(piece)].bounds.min[1]) <= 0.1, `${piece} stands on the ground`);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
