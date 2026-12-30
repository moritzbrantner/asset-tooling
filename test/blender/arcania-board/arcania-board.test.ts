// Arcania's board (docs/arcania-board.md): every piece keeps to its triangles, everybody has the movements the game asks for, feet
// stay on the ground, and what the game downloads stays small. The build runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER only.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { Document } from "@gltf-transform/core";
import { ARCANIA_MOVEMENTS } from "../../../src/arcania-clips.js";
import { ARCANIA_CREATURES, creatureClips, putCreatureClips } from "../../../src/arcania-creatures.js";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { denseClip, rigOf, worldOf } from "../../../src/skeletal-clip.js";
import { ARCANIA_BOARD_FILES, ARCANIA_BOARD_RELEASE, arcaniaTriangles, buildArcaniaBoard, createArcaniaBoardSpec } from "../../../scripts/build-arcania-board.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

/** A pose in whole hundredths; a wheel that has gone round once stands as it stood. */
const rounded = (pose: unknown) => JSON.parse(JSON.stringify(pose, (_, x) => (typeof x === "number" ? Math.round((x % 360) * 100) / 100 + 0 : x))) as unknown;
const MOVEMENTS = ["cast", "death", "hurt", "idle", "move", "strike"];

test("a run names its part and its Python inputs", () => {
  const input = (file: string) => ({ path: file, sha256: "a".repeat(64) });
  const spec = createArcaniaBoardSpec({ part: "places", blenderVersion: "5.3.0", inputs: { script: input("arcania_board.py"), places: input("arcania_places.py") } });
  assert.deepEqual((spec.parameters as { arguments: unknown }).arguments, { schemaVersion: 1, part: "places", texture: 1024, samples: 24 });
  assert.equal(ARCANIA_BOARD_RELEASE, "arcania-board", "one rolling release, never numbered");
  assert.ok(arcaniaTriangles("hand.sword") < arcaniaTriangles("body.plate"));
});

test("every creature stands, goes, strikes, casts, is hurt and falls", () => {
  for (const name of Object.keys(ARCANIA_CREATURES)) {
    const clips = creatureClips(name);
    assert.deepEqual(clips.map((clip) => clip.name).sort(), MOVEMENTS, name);
    for (const clip of clips) {
      if (clip.at !== undefined) assert.ok(clip.at > 0 && clip.at < clip.seconds, `${name} ${clip.name}: the blow falls within the movement`);
      if (clip.loop) assert.deepEqual(rounded(clip.pose(0)), rounded(clip.pose(clip.seconds)), `${name} ${clip.name} closes`);
    }
  }
});

test("a planted foot goes back as fast as the creature goes ahead", () => {
  const document = new Document(), scene = document.createScene();
  const joint = (name: string, at: [number, number, number]) => document.createNode(name).setTranslation(at);
  const root = joint("root", [0, 0, 0]), body = joint("body", [0, 0.54, -0.1]), chest = joint("chest", [0, 0.02, 0.3]);
  scene.addChild(root.addChild(body.addChild(chest)));
  const skin = document.createSkin().addJoint(root).addJoint(body).addJoint(chest);
  // The hound's legs, as adapters/blender/arcania_creatures.py lays them.
  for (const [who, parent, places] of [["fore", chest, [[0.5, 0.25], [0.27, 0.2], [0.055, 0.255]]], ["hind", body, [[0.5, -0.27], [0.25, -0.33], [0.055, -0.27]]]] as const) for (const side of ["l", "r"]) {
    let above = parent, y = parent === chest ? 0.56 : 0.54, z = parent === chest ? 0.2 : -0.1, x = 0;
    places.forEach(([py, pz], k) => {
      const node = joint(`${who}_${"abc"[k]}_${side}`, [k ? 0 : (side === "l" ? 0.115 : -0.115) - x, py - y, pz - z]);
      above.addChild(node); skin.addJoint(node);
      [above, y, z] = [node, py, pz];
    });
  }
  const report = putCreatureClips(document, "hound", root), move = report.find((clip) => clip.name === "move")!;
  assert.ok(move.metresPerSecond > 1, `it trots at ${move.metresPerSecond} m/s`);
  assert.ok(move.slideMetres < 0.005, `a planted foot slides ${move.slideMetres} m`);
});

test("the recipes build a verified kit the game can put figures together from", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 2_400_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "arcania-board-"));
  try {
    const built = await buildArcaniaBoard({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual(kitBudgetViolations(await kitCost(built.bundleDir), KIT_BUDGETS[ARCANIA_BOARD_RELEASE]!), []);
    // The game is also one offline page, and is played on phones.
    const { [ARCANIA_BOARD_FILES.descriptor]: _, ...game } = built.downloads;
    const bytes = Object.values(game).reduce((sum, size) => sum + size, 0);
    assert.ok(bytes < 3.8e6, `the game downloads ${bytes} bytes`);

    const { people, creatures } = built.documents, movements = Object.keys(ARCANIA_MOVEMENTS);
    assert.deepEqual(people.getRoot().listAnimations().map((clip) => clip.getName()).sort(), [...movements].sort());
    assert.deepEqual(creatures.getRoot().listAnimations().map((clip) => clip.getName()).sort(), Object.keys(ARCANIA_CREATURES).flatMap((name) => MOVEMENTS.map((move) => `${name}.${move}`)).sort());
    const rig = rigOf(people), feet = ["ball_l", "ball_r"].map((name) => rig.index.get(name)!);
    for (const name of movements.filter((movement) => /^(idle|run)\.(?!ride)/.test(movement))) {
      const clip = denseClip(rig, people.getRoot().listAnimations().find((animation) => animation.getName() === name)!);
      const lowest = Math.min(...clip.poses.flatMap((pose) => { const world = worldOf(rig, pose); return feet.map((foot) => world.p[foot]![1]); }));
      assert.ok(lowest > -0.03 && lowest < 0.06, `${name}: the lowest foot is at ${lowest}`);
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
