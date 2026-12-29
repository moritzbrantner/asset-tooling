// The field round Siege's castles (docs/siege-field.md): what is taken from other kits keeps its shape at every level, what is made
// has its size, the people's movements fit their limbs, and a page can take it all. The build skips unless ASSET_TOOLING_BLENDER
// names a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { documentBounds, triangles } from "../../../src/kit-bundle.js";
import { FIELD_GROUND, FIELD_MOTIONS, FIELD_RELEASE, FIELD_TAKEN, FIELD_WOOD, buildSiegeField, fieldKey } from "../../../scripts/build-siege-field.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

test("the wood comes from a catalogued file", async () => {
  assert.ok((await readFile("catalog/storage.json", "utf8")).includes(FIELD_WOOD));
});

test("the field is built from the released kits and one recipe", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 1_200_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "siege-field-"));
  try {
    const built = await buildSiegeField({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual(kitBudgetViolations(await kitCost(built.bundleDir), KIT_BUDGETS[FIELD_RELEASE]!), []);

    const level = (piece: string, variant: string) => built.documents[`${fieldKey(piece)}/${variant}`];
    for (const [piece, { levels, thinned = [] }] of Object.entries(FIELD_TAKEN)) {
      const whole = level(piece, "default")!, { min, max } = documentBounds(whole);
      for (let i = 1; i < levels.length + thinned.length; i += 1) {
        const coarse = level(piece, `lod${i}`)!, bounds = documentBounds(coarse);
        assert.ok(triangles(coarse) <= triangles(level(piece, i === 1 ? "default" : `lod${i - 1}`)!) * 0.65, `${piece} lod${i} is hardly coarser`);
        // The other kits answer for their own levels; a wood that is thinned here does not shrink or grow where its trees change.
        if (i < levels.length) continue;
        const size = (from: readonly number[], to: readonly number[]) => Math.hypot(...[0, 1, 2].map((axis) => to[axis]! - from[axis]!));
        const share = size(bounds.min, bounds.max) / size(min, max);
        assert.ok(share > 0.8 && share < 1.2, `${piece} lod${i} is ${share.toFixed(2)} of its size`);
      }
    }
    for (const layer of FIELD_GROUND) assert.equal(level(`ground.${layer}`, "default")!.getRoot().listTextures().length, 2, `${layer} has a colour and a normal map`);

    // A rope is laid end on end; a bundle, stray twigs and all, reaches across a causeway, planks along it.
    const size = (thing: string) => { const { min, max } = documentBounds(level(`thing.${thing}`, "default")!); return [0, 1, 2].map((axis) => max[axis]! - min[axis]!); };
    assert.ok(Math.abs(size("rope")[1]! - 0.5) < 1e-3);
    assert.ok(size("fascine-a")[0]! > 3.9 && size("fascine-a")[1]! < 0.7);
    assert.ok(size("planks-a")[2]! > 4.4 && size("planks-a")[1]! < 0.12);

    const animations = level("motion.people", "default")!.getRoot().listAnimations().map((animation) => animation.getName());
    assert.deepEqual([...animations].sort(), Object.keys(FIELD_MOTIONS).sort());
    const { clips } = built.descriptor.motions;
    for (const gait of ["walk", "walk-brisk", "limp", "jog", "push", "push-heavy"]) assert.ok(clips[gait]!.metresPerLoop > 0.5, `${gait} says how far it goes`);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
