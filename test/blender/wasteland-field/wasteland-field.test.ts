// The land round Dustline's camps (docs/wasteland-field.md): a scan takes the colour it is given, nothing that lies about is as tall
// as what a player can use, and the people's planted feet go as fast as the kit says. The build skips unless ASSET_TOOLING_BLENDER names
// a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, verifyAssetBundle } from "../../../src/asset-bundle.js";
import {
  WASTELAND_ANIMALS, WASTELAND_FIELD_RELEASE, WASTELAND_FIGURES, WASTELAND_GROUND, WASTELAND_MOTIONS, buildWastelandField, graded, halved, wastelandFieldKey,
} from "../../../scripts/build-wasteland-field.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

const linear = (value: number) => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

test("the ground's scans are catalogued", async () => {
  const storage = await readFile("catalog/storage.json", "utf8");
  for (const { scan } of WASTELAND_GROUND) for (const map of ["diff", "nor-gl"]) assert.ok(storage.includes(`"poly-haven.${scan}-${map}-1k-jpg"`), `${scan} ${map}`);
});

test("a graded scan has the colour it was given and keeps its light and dark", () => {
  const pixels = Uint8Array.from([200, 150, 100, 255, 100, 90, 60, 255, 160, 130, 90, 255, 60, 60, 50, 255]);
  const color = [0.3, 0.2, 0.1], out = graded(pixels, { color, contrast: 1, hue: 0.5 });
  for (let c = 0; c < 3; c += 1) {
    const mean = [0, 1, 2, 3].reduce((sum, i) => sum + linear(out[i * 4 + c]!), 0) / 4;
    assert.ok(Math.abs(mean - color[c]!) < 0.01, `channel ${c} is ${mean}`);
  }
  assert.ok(out[0]! > out[8]! && out[8]! > out[4]! && out[4]! > out[12]!);
});

test("normals at half the size stay a unit long", () => {
  const flat = [128, 128, 255, 255], leans = [218, 128, 218, 255];
  const { width, pixels } = halved({ width: 2, height: 2, pixels: Uint8Array.from([...flat, ...leans, ...flat, ...leans]) } as never);
  const n = [0, 1, 2].map((c) => pixels[c]! / 127.5 - 1);
  assert.equal(width, 1);
  assert.ok(Math.abs(Math.hypot(...n) - 1) < 0.02 && n[0]! > 0.3, `${n}`);
});

test("the build has every layer, movement and animal, and keeps to its budget", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 1_200_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "wasteland-field-"));
  try {
    const built = await buildWastelandField({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    const keys = ["pieces", ...WASTELAND_GROUND.map(({ layer }) => `ground.${layer}`), ...Object.keys(WASTELAND_FIGURES).map((name) => `motion.${name}`), ...Object.keys(WASTELAND_ANIMALS).map((name) => `animal.${name}`)];
    assert.deepEqual(manifest.assets.map(({ key }) => key).sort(), keys.map(wastelandFieldKey).sort());
    assert.deepEqual(kitBudgetViolations(await kitCost(built.bundleDir), KIT_BUDGETS[WASTELAND_FIELD_RELEASE]!), []);

    for (const [name, { triangles, bounds, grows }] of Object.entries(built.descriptor.pieces.nodes)) {
      assert.ok(triangles <= 600, `${name} has ${triangles} triangles`);
      // A person is 1.7 m tall, a heap at a site a good metre.
      assert.ok(bounds.max[1]! < (grows ? 0.8 : 0.45), `${name} stands ${bounds.max[1]} m high`);
    }
    for (const [name, { set }] of Object.entries(WASTELAND_FIGURES)) {
      const { clips } = built.descriptor.motions[name]!;
      assert.deepEqual(Object.keys(clips).sort(), Object.keys(WASTELAND_MOTIONS[set]).sort());
      const [walk, jog, run] = ["walk-brisk", "jog", "run"].map((clip) => clips[clip]!.metresPerSecond);
      assert.ok(walk! > 0.8 && jog! > walk! && run! > jog!, `the ${name} walks ${walk}, jogs ${jog} and runs ${run} m/s`);
      assert.equal(clips.stand!.metresPerSecond, 0);
    }
    // Longer legs go further with the same step.
    assert.ok(built.descriptor.motions.man!.clips.walk!.metresPerLoop > built.descriptor.motions.child!.clips.walk!.metresPerLoop);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
