// My Farm's toy farm (docs/toy-farm.md): one run lays every piece on one untextured material and draws its pictures. Buildings stand on
// the ground near their footprint, whatever turns has its numbers, every crop has its three stages, and the single files hold the same
// pieces as the tar. Of the animals the hen is built and measured here, the others in the release build.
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
import { TOY_FARM_GLB_NAME, TOY_FARM_HOME_NAME, TOY_FARM_ICONS_NAME, TOY_FARM_PIECES_KEY, buildToyFarm, toyAnimalKey } from "../../../scripts/build-toy-farm.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

/** Footprints of My Farm, in tiles. */
const FOOTPRINTS: Record<string, [number, number]> = {
  farmhouse: [2, 2], silo: [2, 2], "barn-0": [2, 2], "barn-1": [2, 2], "barn-2": [2, 2], "barn-3": [2, 2], "feed-mill": [1, 1], "chicken-coop": [2, 3], "cow-pasture": [3, 3],
  "delivery-board": [1, 1], "tool-shed": [1, 1], "farm-shop": [2, 1],
};

test("the recipe builds a farm whose pieces fit their tiles, say what moves, and an animal whose feet stand", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 900_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "toy-farm-"));
  try {
    const built = await buildToyFarm({ outDir, only: ["hen"] });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual(manifest.assets.map((entry) => entry.key).sort(), [toyAnimalKey("hen"), TOY_FARM_PIECES_KEY]);
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual(cost.materials, ["toy-farm"]);
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS["toy-farm"]!), []);

    const pieces = built.descriptor.pieces;
    for (const [name, [wide, deep]] of Object.entries(FOOTPRINTS)) {
      const { bounds, triangles } = pieces[name]!;
      assert.ok(bounds.min[1]! > -0.05 && bounds.min[1]! < 0.05, `${name} stands on the ground`);
      for (const [axis, size] of [[0, wide], [2, deep]] as const) assert.ok(Math.max(-bounds.min[axis]!, bounds.max[axis]!) <= size * 0.7, `${name} stays within 1.4 times its footprint`);
      assert.ok(triangles <= 9_000, `${name} has ${triangles} triangles`);
    }
    for (const crop of ["soybean", "carrot", "potato", "tomato"]) {
      const heights = ["early", "mature", "ready"].map((stage) => pieces[`crop-${crop}-${stage}`]!.bounds.max[1]!);
      assert.ok(heights[0]! < heights[1]!, `${crop} grows`);
      for (const stage of ["early", "mature", "ready"]) for (const axis of [0, 2]) assert.ok(Math.abs(pieces[`crop-${crop}-${stage}`]!.bounds.max[axis]!) < 0.5, `${crop} ${stage} stays in its plot`);
    }
    assert.equal((pieces["feed-mill"]!.sails as number[]).length, 3);
    assert.equal((pieces["chicken-coop"]!.nests as number[][]).length, 3);
    assert.equal((pieces["silo"]!.bins as number[][]).length, 3);

    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
    const names = (await Promise.all([TOY_FARM_GLB_NAME, TOY_FARM_HOME_NAME].map(async (file) => (await io.readBinary(new Uint8Array(await readFile(path.join(outDir, file))))).getRoot().listNodes().filter((node) => node.getMesh()).map((node) => node.getName())))).flat();
    assert.deepEqual(names.sort(), Object.keys(pieces).sort());
    assert.equal((await readFile(path.join(outDir, TOY_FARM_ICONS_NAME))).subarray(8, 12).toString("ascii"), "WEBP");
    for (const item of ["wheat", "egg", "milk", "tomato_tart", "coin"]) assert.equal(built.descriptor.icons.cells[`item-${item}`]?.length, 2);

    const hen = await io.readBinary(new Uint8Array(await readFile(path.join(outDir, `${toyAnimalKey("hen")}.glb`))));
    assert.deepEqual(hen.getRoot().listNodes().filter((node) => node.getMesh()).map((node) => node.getName()).sort(), ["hen.brown", "hen.grey", "hen.white"]);
    assert.deepEqual(hen.getRoot().listAnimations().map((clip) => clip.getName()).sort(), [...built.descriptor.animals.hen!.clips].sort());
    assert.equal(hen.getRoot().listTextures().length, 0);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
