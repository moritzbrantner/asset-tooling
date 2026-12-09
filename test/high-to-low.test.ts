// The high-to-low module (#1038, docs/high-to-low.md#the-module): its registered operations, parameters, map sizes and
// workflow entries, without Blender (test/blender/recipes/high-to-low.test.ts runs the stages).
import test from "node:test";
import assert from "node:assert/strict";
import { Document } from "@gltf-transform/core";
import {
  HIGH_TO_LOW_OPERATIONS, HIGH_TO_LOW_TEXEL, createHighToLowRegistration, highToLowMapEdge, highToLowWorkflowEntries, markHighToLow,
  normalizeHighToLowParameters, surfaceArea,
} from "../src/high-to-low.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";

test("the module's three steps are registered operations on GLBs with parameter schemas", async () => {
  const keys = HIGH_TO_LOW_OPERATIONS.map((operation) => `${operation.id}@${operation.version}`).sort();
  assert.deepEqual(keys, ["mesh.high-to-low.bake@1", "mesh.high-to-low.simplify@1", "mesh.high-to-low.source@1"]);
  const ports = Object.fromEntries(HIGH_TO_LOW_OPERATIONS.map((operation) => [operation.id, [operation.inputs.map((p) => p.id), operation.outputs.map((p) => p.id)]]));
  assert.deepEqual(ports["mesh.high-to-low.source"], [["mesh"], ["source"]]);
  assert.deepEqual(ports["mesh.high-to-low.simplify"], [["mesh"], ["mesh"]]);
  assert.deepEqual(ports["mesh.high-to-low.bake"], [["source", "mesh"], ["baked"]]);
  for (const operation of HIGH_TO_LOW_OPERATIONS) {
    assert.equal(operation.category, "mesh.high-to-low");
    assert.ok([...operation.inputs, ...operation.outputs].every((port) => port.mediaTypes.join() === "model/gltf-binary"), operation.id);
    assert.equal((operation.parameterSchema as { additionalProperties: boolean }).additionalProperties, false, operation.id);
  }

  // workflow-editor's palette and its executor take them as they take every other operation.
  const { templates, registrations } = await highToLowWorkflowEntries();
  assert.equal(templates.length, 3);
  assert.deepEqual(registrations.map((registration) => registration.operation.id).sort(), keys.map((key) => key.split("@")[0]));

  // The build identity names the Blender sources a stage runs and the Blender release.
  const bake = await createHighToLowRegistration("bake"), simplify = await createHighToLowRegistration("simplify");
  const [recipe, lodBake] = await Promise.all([readBlenderRecipeSource("high_to_low.py"), readBlenderRecipeSource("lod_bake.py")]);
  assert.deepEqual(bake.implementation, { id: "asset-tooling.high-to-low", version: "1", recipe: "high-to-low-v1", blender: recipe.blenderVersion, script: recipe.sha256, lodBake: lodBake.sha256 });
  assert.equal((simplify.implementation as { lodBake?: string }).lodBake, undefined, "only the bake runs lod_bake.py");
});

test("parameters are checked and their defaults filled, so the build identity never depends on omission", () => {
  assert.deepEqual(normalizeHighToLowParameters("source", { material: "stone" }), { material: "stone", seed: 0, amplitude: 0.008, edge: 0.012 });
  assert.deepEqual(normalizeHighToLowParameters("simplify", { triangles: 350 }), { triangles: 350 });
  assert.deepEqual(normalizeHighToLowParameters("bake", { size: 512 }), { size: 512, samples: 4, margin: 2, occlusion: true, channel: "uv1", maps: ["normal", "occlusion"] });
  assert.deepEqual(normalizeHighToLowParameters("bake", { size: 64, channel: "unique" }).maps, ["normal", "colour", "orm"]);
  assert.deepEqual(normalizeHighToLowParameters("bake", { size: 64, maps: ["occlusion", "normal"] }).maps, ["normal", "occlusion"], "maps in canonical order");
  // A mesh with unique UVs of its own on TEXCOORD_1 (a grown tree's wood charts, #1039) keeps them.
  assert.deepEqual(normalizeHighToLowParameters("bake", { size: 512, channel: "keep-uv1" }), { size: 512, samples: 4, margin: 2, occlusion: true, channel: "keep-uv1", maps: ["normal", "occlusion"] });
  for (const [stage, parameters, pattern] of [
    ["source", { material: "glass" }, /material/],
    ["source", { material: "stone", amplitude: 1 }, /amplitude/],
    ["source", { material: "stone", colour: 1 }, /no parameter 'colour'/],
    ["simplify", { triangles: 8 }, /triangles/],
    ["bake", { size: 300 }, /power of two/],
    ["bake", { size: 64, maps: ["occlusion"] }, /include normal/],
    ["bake", { size: 64, channel: "unique", maps: ["normal"] }, /unique unwrap/],
    ["bake", { size: 64, channel: "uv2" }, /channel/],
  ] as const) assert.throws(() => normalizeHighToLowParameters(stage, parameters), pattern, `${stage} ${JSON.stringify(parameters)}`);
});

test("a bake is sized by the Greyhaven game camera's pixel, about 1 cm", () => {
  assert.ok(Math.abs(HIGH_TO_LOW_TEXEL - 0.01036) < 1e-4, `${HIGH_TO_LOW_TEXEL}`);
  // 10 m² (a 2 m wall module) at 1 cm with three quarters of the page covered wants about 350 texels.
  assert.equal(highToLowMapEdge(10), 512);
  assert.equal(highToLowMapEdge(0.5), 64);
  assert.equal(highToLowMapEdge(1000), 1024, "capped where the KTX2 pass would halve it");
  assert.equal(highToLowMapEdge(1000, { texel: 0.04 }), 1024);
  assert.equal(highToLowMapEdge(100, { texel: 0.04 }), 256, "a piece seen from afar may take 2-4 cm");
  assert.throws(() => highToLowMapEdge(0), /positive area/);
});

test("surfaceArea sums a document's triangles and markHighToLow declares the object-space map", () => {
  const document = new Document(), buffer = document.createBuffer();
  const primitive = document.createPrimitive()
    .setAttribute("POSITION", document.createAccessor().setType("VEC3").setArray(new Float32Array([0, 0, 0, 2, 0, 0, 2, 1, 0, 0, 1, 0])).setBuffer(buffer))
    .setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint16Array([0, 1, 2, 0, 2, 3])).setBuffer(buffer));
  document.createMesh("quad").addPrimitive(primitive);
  assert.equal(surfaceArea(document), 2);
  const material = markHighToLow(document.createMaterial("baked").setExtras({ kept: true }));
  assert.deepEqual(material.getExtras(), { kept: true, normalMapSpace: "object" });
});
