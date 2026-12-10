import assert from "node:assert/strict";
import { test } from "bun:test";
import { createSettlementAssetSpec, settlementPropCatalog } from "../../../scripts/build-settlement-props.js";
import { resolveFurnitureSettings } from "../../../scripts/settlement-furniture-settings.js";

test("the catalogue offers the same furniture settings that enter the saved Blender recipe", () => {
  const catalogue = settlementPropCatalog();
  for (const prop of ["table", "bench", "stool"] as const) {
    const schema = catalogue.assets.find(asset => asset.id === prop)?.parameterSchema;
    assert.ok(schema && "x-opt-in" in schema && schema["x-opt-in"]);
    const settings = resolveFurnitureSettings(prop, { seed: 35, runner: prop === "table" });
    assert.deepEqual(Object.keys(settings).sort(), Object.keys(schema.properties).sort());
    const spec = createSettlementAssetSpec({
      prop, scriptSha256: "a".repeat(64), outpostSha256: "b".repeat(64), commonSha256: "c".repeat(64),
      blenderVersion: "5.3.0", furniture: settings,
    });
    assert.deepEqual(spec.parameters.arguments, { schemaVersion: 1, prop, furniture: settings });
  }
});

test("furniture settings reject unsupported forms, dimensions, and switches", () => {
  assert.throws(() => resolveFurnitureSettings("cart", {}), /table, bench or stool/);
  assert.throws(() => resolveFurnitureSettings("stool", { runner: true }), /requires a table/);
  assert.throws(() => resolveFurnitureSettings("bench", { plankCount: 2.5 }), /integer/);
  assert.throws(() => resolveFurnitureSettings("table", { width: 0.1 }), /Width/);
  assert.throws(() => resolveFurnitureSettings("table", { height: Number.NaN }), /Height/);
  assert.throws(() => resolveFurnitureSettings("table", { surface: "marble" }), /Unknown furniture setting/);
});
