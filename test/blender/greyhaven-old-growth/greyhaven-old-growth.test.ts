// Greyhaven old growth (docs/greyhaven-old-growth.md, #974): the recipe builds a verified gltf-resources-v1 bundle of three
// hero trees, roots, stones, pebbles, mossy branches and ferns on one opaque and one cut-out atlas (plus the trees'
// impostors), with kit-lod-chain-v1 chains that pass the policy, scatter levels for the walk-through cover, trunk and
// stone collision, and the foliage card conventions (wind weights in COLOR_1). The build skips unless
// ASSET_TOOLING_BLENDER names a Blender; it needs the hydrated scans (suite.json).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { Document, NodeIO } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { checkLodChain } from "../../../src/kit-lod-policy.js";
import { assertCollisionFit, assertCollisionPieces, collisionFit } from "../../tree-collision-checks.ts";
import {
  buildGreyhavenOldGrowth, OLD_GROWTH_BARK, OLD_GROWTH_COLLIDERS, OLD_GROWTH_DESCRIPTOR_ATTACHMENT, OLD_GROWTH_FOLIAGE, OLD_GROWTH_IMPOSTOR,
  OLD_GROWTH_PIECES, OLD_GROWTH_PROP_TRIANGLES, OLD_GROWTH_RELEASE, OLD_GROWTH_SCATTER, OLD_GROWTH_TREE_TRIANGLES, OLD_GROWTH_TREES,
  oldGrowthKey, packWindWeights,
} from "../../../scripts/build-greyhaven-old-growth.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

test("wind weights move from the recipe's two extra UV maps into COLOR_1 on the foliage only", () => {
  const document = new Document();
  const buffer = document.createBuffer();
  const accessor = (type: "VEC2" | "VEC3", array: number[]) => document.createAccessor().setType(type).setArray(new Float32Array(array)).setBuffer(buffer);
  const primitive = (material: string) => document.createPrimitive()
    .setAttribute("POSITION", accessor("VEC3", [0, 0, 0, 1, 0, 0, 0, 1, 0]))
    .setAttribute("TEXCOORD_1", accessor("VEC2", [0.2, 0.0, 0.5, 0.25, 1, 1]))
    .setAttribute("TEXCOORD_2", accessor("VEC2", [0.7, 1, 0.1, 1, 0, 1]))
    .setMaterial(document.createMaterial(material));
  const foliage = primitive(OLD_GROWTH_FOLIAGE), bark = primitive(OLD_GROWTH_BARK);
  document.createMesh("tree").addPrimitive(foliage).addPrimitive(bark);
  assert.equal(packWindWeights(document), 1);
  assert.deepEqual([...foliage.getAttribute("COLOR_1")!.getArray()!].map((value) => Number(value.toFixed(4))), [0.2, 1, 0.7, 1, 0.5, 0.75, 0.1, 1, 1, 0, 0, 1]);
  for (const p of [foliage, bark]) assert.deepEqual(p.listSemantics().filter((s) => s.startsWith("TEXCOORD_")), []);
  assert.equal(bark.getAttribute("COLOR_1"), null);
  assert.equal(OLD_GROWTH_RELEASE, "greyhaven-old-growth", "one rolling release, never numbered");
});

// #1112: the bark tubes (trunks, flanges, limbs, roots, branches) face outward at every level,
// checked per shell by ray parity in Blender from the recipes' own builders (no atlases, so it needs no hydrated scans).
const blender = process.env.ASSET_TOOLING_BLENDER;
test("old-growth bark faces outward at every level", { skip: !blender, timeout: 120_000 }, () => {
  const check = spawnSync(blender!, ["--background", "--factory-startup", "--threads", "1", "--python-exit-code", "1",
    "--python", path.join(import.meta.dir, "outward-bark.py")], { encoding: "utf8", timeout: 120_000 });
  assert.ifError(check.error);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

// #1114: from under an ancient tree the crown is leaves, limbs and sky, not the dark core, and from beside it the crown
// keeps its fullness; rays through the recipe's own trees and the foliage atlas's cut-out (no hydrated scans needed).
test("the crown core stays out of view from under the ancient trees", { skip: !blender, timeout: 300_000 }, () => {
  const check = spawnSync(blender!, ["--background", "--factory-startup", "--python-exit-code", "1",
    "--python", path.join(import.meta.dir, "crown-underside.py")], { encoding: "utf8", timeout: 300_000 });
  assert.ifError(check.error);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("the recipe builds a verified kit within its limits and the LOD policy", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 2_400_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "greyhaven-old-growth-"));
  try {
    const built = await buildGreyhavenOldGrowth({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    const variants = (piece: string) => (OLD_GROWTH_SCATTER as readonly string[]).includes(piece) ? ["default", "lod1"]
      : ["default", "lod1", "lod2", "lod3", ...((OLD_GROWTH_TREES as readonly string[]).includes(piece) ? ["impostor"] : [])];
    assert.deepEqual(manifest.assets.map((entry) => `${entry.key}#${entry.variant}`).sort(),
      OLD_GROWTH_PIECES.flatMap((piece) => variants(piece).map((variant) => `${oldGrowthKey(piece)}#${variant}`)).sort());

    // KTX2 only; bark, foliage and the impostors' materials, inside the kit's cost limit.
    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".png")).length, 0);
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual([...cost.materials].sort(), [OLD_GROWTH_BARK, OLD_GROWTH_FOLIAGE, OLD_GROWTH_IMPOSTOR].sort());
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[OLD_GROWTH_RELEASE]!), []);

    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, oldGrowthKey(OLD_GROWTH_PIECES[0]), "default", OLD_GROWTH_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    assert.equal(descriptor.assets.length, OLD_GROWTH_PIECES.length);
    assert.equal(descriptor.foliage.wind.attribute, "COLOR_1");
    for (const asset of descriptor.assets) {
      const tree = (OLD_GROWTH_TREES as readonly string[]).includes(asset.kind);
      assert.ok(asset.triangles <= (tree ? OLD_GROWTH_TREE_TRIANGLES : OLD_GROWTH_PROP_TRIANGLES), `${asset.key}: ${asset.triangles} triangles`);
      if (asset.lodChain) assert.deepEqual(checkLodChain(asset.lodChain, { impostor: tree ? "required" : "forbidden" }), [], asset.key);
      else assert.equal(asset.maxDistance, 60, `${asset.key} is walk-through scatter`);
      if (!OLD_GROWTH_COLLIDERS.includes(asset.kind)) { assert.equal(asset.collision, "none"); continue; }
      if (tree) {
        // The pieces a body walks and jumps against: on the bark, along the trunk and the thick limbs.
        assertCollisionPieces(asset.key, asset.collisionPieces);
        const fit = collisionFit(await new NodeIO().read(path.join(outDir, "pieces", `${asset.kind}.default`, "default.glb")), built.lineage.observations[`${asset.key}#default`].wood, asset.collisionPieces);
        assertCollisionFit(asset.key, fit);
      } else assert.equal(asset.collisionPieces, undefined);
      // Collision: a closed, outward-wound triangle mesh of at most 240 triangles, every edge shared twice.
      const mesh = asset.collisionMesh;
      assert.ok(mesh.triangles.length <= 240, `${asset.key}: ${mesh.triangles.length} collision triangles`);
      const edges = new Set<string>();
      for (const [a, b, c] of mesh.triangles) for (const [p, q] of [[a, b], [b, c], [c, a]]) edges.add(`${p}>${q}`);
      for (const key of edges) assert.ok(edges.has(key.split(">").reverse().join(">")), `${asset.key}: collision edge ${key} has its opposite`);
      let volume = 0;
      for (const [a, b, c] of mesh.triangles) {
        const [p, q, r] = [mesh.vertices[a], mesh.vertices[b], mesh.vertices[c]];
        volume += (p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6;
      }
      assert.ok(volume > 0, `${asset.key}: collision winds outward (${volume})`);
    }
    const tree = (piece: string) => descriptor.assets.find((asset: any) => asset.kind === piece);
    assert.ok(tree("ancient-beech").footprint.height > 20, "the beech towers");
    assert.ok(tree("ancient-oak").footprint.width > tree("ancient-oak").footprint.height * 0.8, "the oak spreads");

    // Foliage: cut-out, double-sided, COLOR_1 wind weights in 0..1; the opaque bark carries none.
    const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
    const fern = manifest.assets.find((entry) => entry.key === oldGrowthKey("fern-hartstongue") && entry.variant === "default")!;
    const document = await io.read(path.join(built.bundleDir, fern.path));
    for (const primitive of document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())) {
      const material = primitive.getMaterial()!;
      assert.equal(material.getName(), OLD_GROWTH_FOLIAGE);
      assert.equal(material.getAlphaMode(), "MASK");
      assert.equal(material.getDoubleSided(), true);
      const wind = primitive.getAttribute("COLOR_1")!;
      const values = [...wind.getArray()!];
      assert.ok(values.every((value) => value >= 0 && value <= 1) && Math.max(...values) > 0.5, "wind weights in 0..1");
      assert.ok(primitive.getAttribute("COLOR_0"), "COLOR_0 stays the tint");
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
