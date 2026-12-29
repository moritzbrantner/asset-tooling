// The street kit (docs/street-kit.md): the recipe builds a verified bundle whose signals, signs and surfaces are what
// the descriptor says.
// The build skips unless ASSET_TOOLING_BLENDER names a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { STREET_KIT, STREET_SURFACES, STREET_TREES, buildStreetKit } from "../../../scripts/build-street-kit.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

test("the recipe builds a verified kit of posts, trees and surfaces that repeat", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 1_500_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "street-kit-"));
  try {
    const built = await buildStreetKit({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual([...new Set(manifest.assets.map((entry) => entry.key))].sort(), Object.keys(STREET_KIT.pieces).map((piece) => `street.${piece}`).sort());
    const cost = await kitCost(built.bundleDir);
    // The pieces share one material; every surface repeats and so has its own.
    assert.deepEqual(cost.materials, ["street", ...STREET_SURFACES.map((surface) => `street-${surface}`)].sort());
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS["street-kit"]!), []);

    const pieces = Object.fromEntries((built.descriptor.assets as any[]).map((asset) => [asset.key, asset]));
    // Red over amber over green, all in front of the head; a mast's second head hangs over the road.
    const { lenses: post } = pieces["street.signal.post"], { lenses: mast } = pieces["street.signal.mast"];
    assert.equal(post.length, 3);
    assert.equal(mast.length, 6);
    for (const head of [post, mast.slice(0, 3), mast.slice(3)]) assert.ok(head[0][1] > head[1][1] && head[1][1] > head[2][1] && head[0][0] > 0);
    assert.ok(mast[5][1] > 4.5 && mast[5][2] > 4, "lorries pass below the head over the road");
    for (const [key, piece] of Object.entries(pieces)) if (!key.startsWith("street.surface.")) assert.ok(piece.bounds.min[1] <= 0.001, `${key} stands on the ground`);
    for (const tree of STREET_TREES) {
      const levels = pieces[`street.tree.${tree}`].lods.levels;
      assert.equal(levels.length, 3, `${tree} has three levels`);
      assert.ok(levels[2].triangles <= 30);
    }
    const { rows, bays, bay, storey } = pieces["street.surface.facades"];
    assert.equal(new Set(rows).size, 16);
    assert.deepEqual([bays, bay, storey], [16, 3, 3]);
    for (const surface of STREET_SURFACES) {
      const document = built.documents[`surface.${surface}/default`]!;
      const texture = document.getRoot().listMaterials()[0]!.getBaseColorTextureInfo()!;
      assert.deepEqual([texture.getWrapS(), texture.getWrapT()], [10497, 10497], `${surface} repeats`);
      if (surface !== "facades") assert.ok(pieces[`street.surface.${surface}`].repeat >= 4);
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
