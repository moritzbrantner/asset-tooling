import test from "node:test";
import assert from "node:assert/strict";
import { Document } from "@gltf-transform/core";
import { BED_PIECES, bedKey, packWind } from "../scripts/village-beds.ts";

test("packWind stores _WIND as normalized bytes, clamped, and leaves other streams alone", () => {
  const document = new Document();
  const buffer = document.createBuffer();
  const wind = document.createAccessor().setType("VEC4").setArray(new Float32Array([0, 1, 0.5, 0, 1.2, -0.1, 0.25, 0])).setBuffer(buffer);
  const position = document.createAccessor().setType("VEC3").setArray(new Float32Array([0, 0, 0, 1, 0, 0])).setBuffer(buffer);
  const primitive = document.createPrimitive().setAttribute("POSITION", position).setAttribute("_WIND", wind);
  document.createMesh().addPrimitive(primitive);
  packWind(document);
  const packed = primitive.getAttribute("_WIND")!;
  assert.equal(packed.getComponentType(), 5121);
  assert.ok(packed.getNormalized());
  assert.deepEqual([...packed.getArray()!], [0, 255, 128, 0, 255, 0, 64, 0]);
  assert.equal(position.getComponentType(), 5126);
});

test("bed and crop keys sit under the garden's prefix", () => {
  assert.deepEqual(BED_PIECES.map(bedKey).filter((key) => !key.startsWith("village-garden.kit.")), []);
});
