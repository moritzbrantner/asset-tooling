import { expect, test } from "bun:test";
import { Document, NodeIO } from "@gltf-transform/core";
import { packVegetationStreams } from "../src/vegetation-streams.ts";

test("vegetation packs atlas coordinates and tint without moving roots, wind or folds", async () => {
  const doc = new Document(), buffer = doc.createBuffer();
  const part = doc.createPrimitive();
  doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(part)));
  const uv = doc.createAccessor().setBuffer(buffer).setType("VEC2").setArray(new Float32Array([0, .23, .6, .7, 1, 1]));
  const color = doc.createAccessor().setBuffer(buffer).setType("VEC4").setNormalized(true)
    .setArray(new Uint16Array([0, 1000, 65535, 65535, 0, 2000, 0, 65535, 0, 3000, 0, 65535]));
  const pos = doc.createAccessor().setBuffer(buffer).setType("VEC3").setArray(new Float32Array([0, 0, 0, 0, 1, 0, 1, 0, 0]));
  const wind = color.clone();
  part.setAttribute("POSITION", pos).setAttribute("COLOR_0", color).setAttribute("TEXCOORD_0", uv).setAttribute("_WIND", wind);
  const original = wind.getArray()!.slice();
  packVegetationStreams(doc);
  packVegetationStreams(doc);
  const io = new NodeIO();
  const delivered = (await io.readBinary(await io.writeBinary(doc))).getRoot().listMeshes()[0]!.listPrimitives()[0]!;
  expect(delivered.getAttribute("_WIND")!.getArray()).toEqual(original);
  expect(delivered.getAttribute("POSITION")!.getArray()).toEqual(pos.getArray());
  expect(delivered.getAttribute("TEXCOORD_0")!.getArray()).toBeInstanceOf(Uint16Array);
  expect(delivered.getAttribute("COLOR_0")!.getArray()).toBeInstanceOf(Uint8Array);
  expect(Math.abs(delivered.getAttribute("COLOR_0")!.getElement(1, [])[1]! - 2000 / 65535)).toBeLessThan(.5 / 255);
  expect(Math.abs(delivered.getAttribute("TEXCOORD_0")!.getElement(0, [])[1]! - .23)).toBeLessThan(.5 / 65535);
  const tiled = new Float32Array([-1, 0, 0, 2, 1, 1]);
  uv.setArray(tiled).setNormalized(false);
  const alpha = new Uint16Array(original);
  alpha[3] = 33000;
  color.setArray(alpha);
  packVegetationStreams(doc);
  expect(uv.getArray()).toBe(tiled);
  expect(color.getArray()).toBe(alpha);
});

test("a tint shared with wind retains the original wind precision", () => {
  const doc = new Document();
  const values = new Float32Array([0.01234, 0.12345, 0.56789, 1]);
  const stream = doc.createAccessor().setType("VEC4").setArray(values);
  doc.createMesh().addPrimitive(doc.createPrimitive().setAttribute("COLOR_0", stream).setAttribute("_WIND", stream));
  packVegetationStreams(doc);
  expect(stream.getArray()).toBe(values);
  expect(stream.getNormalized()).toBe(false);
});
