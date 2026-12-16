// Greyhaven meadow (docs/greyhaven-meadow.md, #570): the recipe builds a verified gltf-resources-v1 bundle of eight
// walk-through grass and flower patches on one cut-out atlas, each at most a few hundred triangles, with one
// reduced level, drawn only to 60 m, and no collision. The build skips unless ASSET_TOOLING_BLENDER
// names a Blender; it needs the hydrated Quaternius grass and flower textures (suite.json).
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import {
  MEADOW_DESCRIPTOR_ATTACHMENT, MEADOW_MATERIAL, MEADOW_PIECES, MEADOW_RELEASE, MEADOW_TRIANGLES,
  buildGreyhavenMeadow, createMeadowSpec, meadowKey, parseMeadowRecipe,
} from "../../../scripts/build-greyhaven-meadow.ts";
import { resolveAssetObject } from "../../../src/asset-store.js";
import { readBlenderRecipeSource } from "../../../src/blender-recipe-source.js";
import { buildKitPart, SCATTER_LOD_DISTANCES, SCATTER_MAX_DISTANCE } from "../../../src/kit-bundle.js";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

test("the meadow spec runs the packaged recipe for exactly one piece and level", () => {
  const hashes = { script: "a".repeat(64), grass: "b".repeat(64), flowers: "c".repeat(64) };
  const authored = parseMeadowRecipe({ grassTallHeightScale: 1.38 });
  const settings = { hashes, blenderVersion: "5.2.2", ...authored };
  const spec = createMeadowSpec({ piece: "flowers-red", level: 1, ...settings });
  assert.deepEqual(spec.parameters, { blenderVersion: "5.2.2", arguments: { schemaVersion: 1, piece: "flowers-red", level: 1 } });
  for (const level of [0, 1]) {
    assert.deepEqual(createMeadowSpec({ piece: "grass-tall", level, ...settings }).parameters,
      { blenderVersion: "5.2.2", arguments: { schemaVersion: 1, piece: "grass-tall", level, grassTallHeightScale: 1.38 } });
  }
  for (const grassTallHeightScale of [Infinity, 0.49, 1.51, "1.25"]) {
    assert.throws(() => parseMeadowRecipe({ grassTallHeightScale }), /grassTallHeightScale/);
  }
  assert.equal(spec.assetId, "greyhaven-meadow.kit.flowers-red");
  assert.equal(MEADOW_RELEASE, "greyhaven-meadow", "one rolling release, never numbered");
});

test("the same recipe accepts dryness, height, or both", () => {
  const appearance = parseMeadowRecipe({ grassDryness: 0.65 });
  assert.deepEqual(appearance, { grassTallHeightScale: 1, grassDryness: 0.65 });
  const combined = parseMeadowRecipe({ grassDryness: 1, grassTallHeightScale: 1.38 });
  const hashes = { script: "a".repeat(64), grass: "b".repeat(64), flowers: "c".repeat(64) };
  const settings = { hashes, blenderVersion: "5.2.2", ...combined };
  for (const level of [0, 1]) {
    const expected = { schemaVersion: 1, piece: "grass-tall", level, grassTallHeightScale: 1.38, grassDryness: 1 };
    assert.deepEqual(createMeadowSpec({ piece: "grass-tall", level, ...settings }).parameters,
      { blenderVersion: "5.2.2", arguments: expected });
    assert.deepEqual(createMeadowSpec({ piece: "grass-dry", level, ...settings }).parameters,
      { blenderVersion: "5.2.2", arguments: { schemaVersion: 1, piece: "grass-dry", level } });
    assert.deepEqual(createMeadowSpec({ piece: "flowers-mixed", level, ...settings }).parameters,
      { blenderVersion: "5.2.2", arguments: { schemaVersion: 1, piece: "flowers-mixed", level, grassDryness: 1 } });
  }
  for (const grassDryness of [-0.01, 1.01, NaN, "0.65", false]) {
    assert.throws(() => parseMeadowRecipe({ grassDryness }), /grassDryness/);
  }
  assert.throws(() => parseMeadowRecipe({ grassDryness: 0.6, grassHeight: 1.3 }), /meadow recipe/);
});

test("the recipe builds a verified, cheap walk-through kit on one cut-out atlas", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 1_200_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "greyhaven-meadow-"));
  try {
    const built = await buildGreyhavenMeadow({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual(manifest.assets.map((entry) => `${entry.key}#${entry.variant}`).sort(),
      MEADOW_PIECES.flatMap((piece) => ["default", "lod1"].map((variant) => `${meadowKey(piece)}#${variant}`)).sort());

    // One cut-out atlas, KTX2 and stored once, inside the kit's cost limit.
    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".png")).length, 0);
    assert.equal(resources.filter((name) => name.endsWith(".ktx2")).length, 1);
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual(cost.materials, [MEADOW_MATERIAL]);
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[MEADOW_RELEASE]!), []);

    for (const entry of manifest.assets) {
      const scene = JSON.parse(await readFile(path.join(built.bundleDir, entry.path), "utf8"));
      const attributes = scene.meshes[0].primitives[0].attributes;
      for (const [semantic, type] of [["TEXCOORD_0", 5123], ["COLOR_0", 5121]] as const) {
        const stream = scene.accessors[attributes[semantic]];
        assert.equal(stream.componentType, type, entry.path + " " + semantic);
        assert.equal(stream.normalized, true, entry.path + " " + semantic);
      }
    }

    // Cut-out, double-sided cards that carry COLOR_0, so the game can tint them.
    for (const [name, document] of Object.entries(built.documents)) {
      const materials = document.getRoot().listMaterials();
      assert.deepEqual(materials.map((material) => material.getName()), [MEADOW_MATERIAL], `${name}: one material`);
      assert.equal(materials[0]!.getAlphaMode(), "MASK", `${name}: cut-out`);
      assert.equal(materials[0]!.getDoubleSided(), true, `${name}: double-sided cards`);
      for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) assert.ok(primitive.getAttribute("COLOR_0"), `${name}: cards carry COLOR_0`);
    }

    const recipe = await readBlenderRecipeSource("greyhaven_meadow.py");
    const { sources } = built.lineage;
    const files = {
      "greyhaven_meadow.py": recipe.bytes,
      "grass.png": await resolveAssetObject(outDir, sources.grass.asset),
      "flowers.png": await resolveAssetObject(outDir, sources.flowers.asset),
    };
    for (const [level, lod] of ["default", "lod1"].entries()) {
      const altered = await buildKitPart(outDir, {
        workspace: path.join(outDir, "dry-flowers-" + lod), files,
        spec: createMeadowSpec({ piece: "flowers-mixed", level, grassDryness: 0.65, blenderVersion: recipe.blenderVersion,
          hashes: { script: recipe.sha256, grass: sources.grass.asset.sha256, flowers: sources.flowers.asset.sha256 } }),
      });
      const reference = built.documents["flowers-mixed." + lod]!.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
      const revised = altered.document.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
      assert.deepEqual(reference.getIndices()!.getArray(), revised.getIndices()!.getArray());
      for (const attr of ["POSITION", "NORMAL", "TEXCOORD_0"]) {
        assert.deepEqual(reference.getAttribute(attr)!.getArray(), revised.getAttribute(attr)!.getArray());
      }
      assert.deepEqual(reference.getMaterial()!.getBaseColorTexture()!.getImage(), revised.getMaterial()!.getBaseColorTexture()!.getImage());
      const uv = reference.getAttribute("TEXCOORD_0")!;
      const oldColour = reference.getAttribute("COLOR_0")!;
      const newColour = revised.getAttribute("COLOR_0")!;
      let changedGrass = 0;
      let flowerVertices = 0;
      for (let i = 0; i < uv.getCount(); i++) {
        const [u, v] = uv.getElement(i, []);
        const before = oldColour.getElement(i, []);
        const after = newColour.getElement(i, []);
        if (u! > 0.5 && v! > 0.25 && v! < 0.5) {
          // The flower stems and heads occupy these atlas cells (glTF V down).
          assert.deepEqual(before, after);
          flowerVertices++;
        } else if (before.some((value, index) => value !== after[index])) {
          changedGrass++;
        }
      }
      assert.ok(changedGrass > 0 && flowerVertices > 0, lod + ": changed grass around unchanged flowers");
    }

    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, meadowKey(MEADOW_PIECES[0]), "default", MEADOW_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    assert.equal(descriptor.assets.length, MEADOW_PIECES.length);
    const tan = Math.tan(30 * Math.PI / 180);
    for (const asset of descriptor.assets) {
      assert.equal(asset.collision, "none", `${asset.key} is walk-through`);
      assert.ok(asset.bounds.min[1] < 0 && asset.bounds.min[1] > -0.05, `${asset.key}: card feet sink just below the ground`);
      assert.ok(asset.footprint.height > 0.2 && asset.footprint.height < 1.2, `${asset.key}: ${asset.footprint.height} m tall`);
      // Ragged patches that wander along X, not round blobs.
      assert.ok(asset.footprint.width > asset.footprint.depth, `${asset.key} is longer than it is wide`);
      const [lod0, lod1, ...rest] = asset.lods.levels;
      assert.equal(rest.length, 0, `${asset.key}: no far level`);
      assert.equal(asset.maxDistance, SCATTER_MAX_DISTANCE, `${asset.key}: not drawn beyond ${SCATTER_MAX_DISTANCE} m`);
      assert.ok(lod0.triangles <= MEADOW_TRIANGLES, `${asset.key}: ${lod0.triangles} triangles`);
      assert.ok(lod1.triangles * 2 <= lod0.triangles, `${asset.key}: lod1 ${lod1.triangles} is at most half of ${lod0.triangles}`);
      assert.deepEqual([lod0.referenceMaxDistance, lod1.referenceMaxDistance], [...SCATTER_LOD_DISTANCES], `${asset.key}: full detail to 40 m, the reduced level to 60 m`);
      assert.ok(Math.abs(asset.lods.boundingSphere.radius / (lod0.minScreenSize * tan) - lod0.referenceMaxDistance) < 1, `${asset.key}: full detail ends about ${lod0.referenceMaxDistance} m away`);
      assert.equal(lod1.minScreenSize, 0);
      assert.ok(asset.coverM2 > 0.3, `${asset.key} covers ${asset.coverM2} m²`);
    }
    const piece = (kind: string) => descriptor.assets.find((asset: any) => asset.kind === kind);
    assert.ok(piece("grass-tall").footprint.height > piece("grass-short").footprint.height * 1.5, "tall grass is tall");
    for (const kind of ["flowers-yellow", "flowers-white", "flowers-red", "flowers-mixed"]) assert.ok(piece(kind).flowers >= 10, `${kind} has flowers`);
    for (const kind of ["grass-short", "grass-tall", "grass-clump", "grass-dry"]) assert.equal(piece(kind).flowers, 0, `${kind} has no flowers`);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
