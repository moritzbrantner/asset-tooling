// The animation kit's mannequins (docs/humanoid-animations.md#the-mannequin): light, on the shared skeleton to the last bit,
// at most four joints a vertex, as tall as the body they stand for and standing on the ground.
// Skips unless ASSET_TOOLING_BLENDER names a Blender.
import assert from "node:assert/strict";
import test from "node:test";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { resolveAssetObject } from "../../../src/asset-store.js";
import { documentBounds, triangles } from "../../../src/kit-bundle.js";
import { rigOf, type Rig } from "../../../src/skeletal-clip.js";
import { buildMannequin } from "../../../scripts/build-humanoid-animations.ts";
import { figureParts } from "../../../scripts/build-ranger-character.ts";
import { rangerSourceImporter } from "../../../scripts/ranger-sources.ts";

test("both mannequins are light, skinned to the shared skeleton and stand on the ground", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 600_000,
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "humanoid-animations-"));
  try {
    for (const [figure, height] of [["male", 1.81], ["female", 1.68]] as const) {
      const { outfit, body, head, onRig } = await figureParts(root, { figure, product: "body", sources: await rangerSourceImporter(root, figure), log: () => {} });
      const bytes = new Uint8Array(await resolveAssetObject(root, await onRig(outfit, head, body))), rig = rigOf(await new NodeIO().readBinary(bytes));
      const { document } = await buildMannequin(root, figure, bytes, rig), own = rigOf(document), count = triangles(document), bounds = documentBounds(document);
      assert.ok(count >= 1500 && count <= 3000, `${count} triangles`);
      const joints = ({ names, translation, rotation, parent }: Rig) => Object.fromEntries(names.map((name, k) => [name, [names[parent[k]!] ?? null, translation[k], rotation[k]]] as const).sort(([a], [b]) => (a < b ? -1 : 1)));
      assert.deepEqual(joints(own), joints(rig), "the skeleton is the body's");
      assert.ok(Math.abs(bounds.max[1] - height) < 0.02 && Math.abs(bounds.min[1]) < 0.005, JSON.stringify(bounds));
      const primitive = document.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
      assert.equal(document.getRoot().listMaterials().length, 1);
      assert.deepEqual(primitive.listSemantics().sort(), ["COLOR_0", "JOINTS_0", "NORMAL", "POSITION", "WEIGHTS_0"], "one set of weights: at most four joints a vertex");
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
