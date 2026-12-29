// The Raid Defense settlement (docs/raid-settlement.md): one run lays every piece, untextured and on one material. Buildings stand
// on the ground inside their cell, whatever aims or turns has its numbers, and the single file holds the same pieces as the tar.
// The build skips unless ASSET_TOOLING_BLENDER names a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { RAID_SETTLEMENT_GLB_NAME, RAID_SETTLEMENT_KEY, buildRaidSettlement } from "../../../scripts/build-raid-settlement.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

test("the recipe builds a settlement whose pieces fit their cells and say where they turn", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 600_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "raid-settlement-"));
  try {
    const built = await buildRaidSettlement({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual(manifest.assets.map((entry) => entry.key), [RAID_SETTLEMENT_KEY]);
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual(cost.materials, ["raid-settlement"]);
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS["raid-settlement"]!), []);

    const pieces = built.descriptor.pieces;
    const buildings = ["sawmill", "storage", "house", "workshop", "outpost", "gate"];
    const towers = ["arrow", "cannon", "precision", "siege"];
    for (const name of [...buildings, ...towers.flatMap((tower) => [1, 2, 3].map((level) => `${tower}-${level}`)), "town-hall"]) {
      const half = name === "town-hall" ? 1.5 : 0.62;
      for (const variant of [name, `${name}-hurt`]) {
        const { bounds, triangles } = pieces[variant]!;
        assert.ok(bounds.min[1]! > -0.05 && bounds.min[1]! < 0.05, `${variant} stands on the ground`);
        for (const axis of [0, 2]) assert.ok(bounds.min[axis]! >= -half && bounds.max[axis]! <= half, `${variant} stays in its cell`);
        assert.ok(triangles <= 3_500, `${variant} has ${triangles} triangles`);
      }
      assert.ok(pieces[`${name}-hurt`]!.triangles < pieces[name]!.triangles, `${name} loses parts in a fight`);
    }
    // A turret stands on its tower, and a higher level is a higher tower.
    for (const tower of towers) {
      const heads = [1, 2, 3].map((level) => (pieces[`${tower}-${level}`]!.head as number[])[1]!);
      assert.ok(heads[0]! < heads[1]! && heads[1]! < heads[2]!, `${tower} grows`);
      assert.equal((pieces[`${tower}-head`]!.tilt as number[]).length, 3);
    }
    for (const name of ["storage", "sawmill", "workshop", "town-hall", "site", "outpost"]) assert.ok((pieces[name]!.slots as number[][]).length >= 5, `${name} has places for stock`);

    const single = await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder }).readBinary(new Uint8Array(await readFile(path.join(outDir, RAID_SETTLEMENT_GLB_NAME))));
    const names = single.getRoot().listNodes().filter((node) => node.getMesh()).map((node) => node.getName()).sort();
    assert.deepEqual(names, Object.keys(pieces).sort());
    assert.equal(single.getRoot().listTextures().length, 0);
    assert.ok(built.glb.byteLength < 1_000_000, "a phone downloads less than a megabyte");
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
