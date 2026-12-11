import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { NodeIO } from "@gltf-transform/core";
import { buildSelectedSettlementProp, SETTLEMENT_TRIANGLE_BUDGET } from "../../../scripts/build-settlement-props.ts";

const round = (value: number) => Math.round(value * 1000) / 1000;

test("the cottage hearth exports grounded masonry and cooking attachment points", {
  skip: process.env.BLENDER_TESTS !== "1" || !process.env.ASSET_TOOLING_BLENDER,
  timeout: 60_000,
}, async () => {
  const outDir = await mkdtemp(join(tmpdir(), "settlement-cooking-hearth-"));
  try {
    const built = await buildSelectedSettlementProp({ outDir, prop: "hearth" });
    const { bounds, collisionProxies, key, triangles } = built.descriptor;
    assert.equal(key, "settlement.props.hearth");
    assert.deepEqual(bounds, { min: [-0.9, 0, -0.6], max: [0.9, 2.6, 0.25] });
    assert.deepEqual(collisionProxies, [
      { name: "hearth", center: [0, 0.565, -0.175], size: [1.8, 1.13, 0.85], tag: "solid" },
      { name: "flue", center: [0, 1.865, -0.34], size: [1.4, 1.47, 0.52], tag: "solid" },
    ]);
    assert.ok(triangles <= SETTLEMENT_TRIANGLE_BUDGET.hearth);
    const document = await new NodeIO().readBinary(await readFile(built.model.path));
    const root = document.getRoot().listNodes().find((node) => node.getName() === "settlement.hearth");
    assert.ok(root);
    for (const [name, position] of [["fire", [0, 0.4, -0.3]], ["flue", [0, 2.6, -0.425]]] as const) {
      const anchor = root.listChildren().find((node) => node.getName() === name);
      assert.ok(anchor, `exported ${name} anchor`);
      assert.equal(anchor.getMesh(), null);
      assert.deepEqual(anchor.getWorldTranslation().map(round), position);
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
