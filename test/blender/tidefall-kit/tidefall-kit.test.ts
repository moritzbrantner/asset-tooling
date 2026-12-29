// The Tidefall kit (docs/tidefall-kit.md): both teams' figures share the joints their movements are made for, feet keep to
// the ground they stand on, and buildings break and fall without going through it. The build runs with BLENDER_TESTS=1 and
// ASSET_TOOLING_BLENDER only.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { denseClip, rigOf, worldOf } from "../../../src/skeletal-clip.js";
import { TIDEFALL_FIGURES, TIDEFALL_MOVEMENTS } from "../../../src/tidefall-clips.js";
import { buildTidefallKit, createTidefallSpec, TIDEFALL_BUILDINGS, TIDEFALL_RELEASE, TIDEFALL_TEAMS, tidefallKey, tidefallTriangles } from "../../../scripts/build-tidefall-kit.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

test("a Tidefall spec names its part and runs the recipe with the shared shapes", () => {
  const input = (file: string) => ({ path: file, sha256: "a".repeat(64) });
  const spec = createTidefallSpec({ run: { name: "figure.vale.tide", arguments: { figure: "vale", team: "tide" } }, blenderVersion: "5.3.0", inputs: { script: input("tidefall_figures.py"), shapes: input("tidefall_shapes.py") } });
  assert.deepEqual(Object.keys(spec.inputs).sort(), ["script", "shapes"]);
  assert.deepEqual((spec.parameters as { arguments: unknown }).arguments, { schemaVersion: 1, figure: "vale", team: "tide" });
  assert.equal(TIDEFALL_RELEASE, "tidefall-kit", "one rolling release, never numbered");
  assert.ok(tidefallTriangles("figure.guard.tide") < tidefallTriangles("figure.vale.tide"), "the longest start of a name counts");
});

test("the recipes build a verified kit whose figures move and whose buildings fall", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 2_400_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "tidefall-kit-"));
  try {
    const built = await buildTidefallKit({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    const keys = new Set(manifest.assets.map((entry) => entry.key));
    for (const team of TIDEFALL_TEAMS) {
      for (const figure of TIDEFALL_FIGURES) assert.ok(keys.has(tidefallKey(`figure.${figure}.${team}`)));
      for (const building of TIDEFALL_BUILDINGS) assert.ok(keys.has(tidefallKey(`building.${building}.${team}`)));
    }
    assert.deepEqual(kitBudgetViolations(await kitCost(built.bundleDir), KIT_BUDGETS[TIDEFALL_RELEASE]!), []);

    for (const figure of TIDEFALL_FIGURES) {
      const joints = (team: string) => built.documents[`figure.${figure}.${team}`]!.getRoot().listSkins()[0]!.listJoints().map((joint) => joint.getName());
      assert.deepEqual(joints("tide"), joints("ember"), `${figure}'s movements serve both teams`);
      const document = built.documents[`clips.${figure}`]!, rig = rigOf(document), feet = ["ball_l", "ball_r"].map((name) => rig.index.get(name)!);
      const names = document.getRoot().listAnimations().map((clip) => clip.getName());
      assert.deepEqual(names.sort(), Object.keys(TIDEFALL_MOVEMENTS[figure]).sort());
      for (const name of ["idle", "run"]) {
        const clip = denseClip(rig, document.getRoot().listAnimations().find((animation) => animation.getName() === name)!);
        const lowest = Math.min(...clip.poses.flatMap((pose) => { const world = worldOf(rig, pose); return feet.map((foot) => world.p[foot]![1]); }));
        assert.ok(lowest > -0.03 && lowest < 0.06, `${figure} ${name}: the lowest foot is at ${lowest}`);
      }
    }
    for (const building of TIDEFALL_BUILDINGS) for (const team of TIDEFALL_TEAMS) {
      const document = built.documents[`building.${building}.${team}`]!, rig = rigOf(document);
      const play = (name: string) => denseClip(rig, document.getRoot().listAnimations().find((animation) => animation.getName() === name)!);
      const wound = play("wound"), collapse = play("collapse");
      const height = (pose: (typeof wound.poses)[number]) => Math.max(...worldOf(rig, pose).p.map((p) => p[1]));
      assert.ok(height(collapse.poses.at(-1)!) < height(collapse.poses[0]!) * 0.6, `${building}.${team} comes down`);
      for (const pose of [wound.poses.at(-1)!, collapse.poses.at(-1)!]) assert.ok(Math.min(...worldOf(rig, pose).p.map((p) => p[1])) > -0.15, `${building}.${team} stays on the ground`);
      const apart = Math.max(...worldOf(rig, wound.poses.at(-1)!).p.map((p, j) => Math.hypot(...p.map((v, k) => v - worldOf(rig, collapse.poses[0]!).p[j]![k]!))));
      assert.ok(apart < 0.15, `${building}.${team}: collapse begins where wound ends (${apart} m)`);
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
