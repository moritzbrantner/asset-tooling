// The road vehicles (docs/road-vehicles.md): the recipe builds a verified bundle on one atlas, at the sizes the
// descriptor promises, whose wheels stand on the ground and whose lorry hangs together.
// The build skips unless ASSET_TOOLING_BLENDER names a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { CYCLISTS, PEDAL_PHASES, ROAD_VEHICLES, VEHICLES, VEHICLE_SIZES, buildRoadVehicles } from "../../../scripts/build-road-vehicles.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

test("the recipe builds a verified kit whose vehicles have their real measures", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 1_500_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "road-vehicles-"));
  try {
    const built = await buildRoadVehicles({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual([...new Set(manifest.assets.map((entry) => entry.key))].sort(), Object.keys(ROAD_VEHICLES.pieces).map((piece) => `road.${piece}`).sort());
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual(cost.materials, ["road-vehicles"]);
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS["road-vehicles"]!), []);

    const pieces = Object.fromEntries((built.descriptor.assets as any[]).map((asset) => [asset.key, asset]));
    const near = (actual: number, wanted: number, within: number, what: string) => assert.ok(Math.abs(actual - wanted) <= within, `${what}: ${actual}, not ${wanted}`);
    for (const vehicle of VEHICLES) {
      const { bounds: paint } = pieces[`road.${vehicle}.paint`], trim = pieces[`road.${vehicle}.trim`], { bounds: far } = pieces[`road.${vehicle}.far`];
      const [length, width, height] = VEHICLE_SIZES[vehicle];
      const high = Math.max(paint.max[1], trim.bounds.max[1]);
      const long = Math.max(paint.max[0], trim.bounds.max[0]) - Math.min(paint.min[0], trim.bounds.min[0]);
      near(long, length, 0.02, `the ${vehicle}'s length`);
      near(high, height, 0.02, `the ${vehicle}'s height`);
      // From afar it is the same vehicle: as long, as high and as wide, but for its mirrors.
      near(far.max[0] - far.min[0], length, 0.25, `the far ${vehicle}'s length`);
      near(far.max[1], height, 0.3, `the far ${vehicle}'s height`);
      near(far.max[2] - far.min[2], width, 0.4, `the far ${vehicle}'s width`);
      for (const { at, radius } of trim.wheels) {
        near(at[1], radius, 1e-6, `a wheel of the ${vehicle} on the ground`);
        assert.ok(Math.abs(at[2]) < width / 2 + 0.02, `a wheel of the ${vehicle} under its body`);
      }
      const steering = trim.wheels.filter((wheel: any) => wheel.steers).length;
      assert.equal(steering, vehicle === "trailer" ? 0 : 2, `the ${vehicle} steers with its front wheels`);
      assert.ok(trim.lamps["tail-left"][2] < 0 && trim.lamps["tail-right"][2] > 0, `the ${vehicle}'s lamps are on their sides`);
    }
    // Hung on its tractor the trailer clears the cab, and together they are eleven metres long.
    const tractor = pieces["road.tractor.trim"], [coupling] = tractor.coupling, trailer = pieces["road.trailer.paint"].bounds;
    const lorry = VEHICLE_SIZES.tractor[0] / 2 - coupling - Math.min(trailer.min[0], pieces["road.trailer.trim"].bounds.min[0]);
    near(lorry, 11, 0.2, "the lorry's length");

    // Every leg of the turn leaves the foot above the road, and no two of them are alike.
    const lows = Array.from({ length: PEDAL_PHASES }, (_, phase) => pieces[`road.cyclist.legs-${String(phase).padStart(2, "0")}`].bounds);
    for (const bounds of lows) assert.ok(bounds.min[1] > 0.05, `a pedal ${bounds.min[1]} m over the road`);
    assert.equal(new Set(lows.map((bounds) => JSON.stringify(bounds))).size, PEDAL_PHASES);
    for (const letter of CYCLISTS) assert.equal(pieces[`road.cyclist.trim-${letter}`].wheels.length, 2);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
