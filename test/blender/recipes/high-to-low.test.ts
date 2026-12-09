// The high-to-low module's operations on the managed Blender (#1038, docs/high-to-low.md#the-module): a box's detailed
// stone source, its game mesh at a budget, and an object-space normal and occlusion bake on TEXCOORD_1 beside the box's
// tiling UVs on TEXCOORD_0, chained through runAssetOperation as a kit build chains them.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { Document, NodeIO } from "@gltf-transform/core";
import { resolveAssetObject, storeAssetObject } from "../../../src/asset-store.js";
import { highToLowWorkflowEntries, runHighToLow } from "../../../src/high-to-low.js";
import { decodePng } from "../../../src/lod-bake.js";

/** A box `size` metres (x, y, z) standing on y = 0, each face its own quad with UVs over [0, 1] (tiling), COLOR_0 white. */
function box([x, y, z]: readonly [number, number, number]) {
  const document = new Document(), buffer = document.createBuffer();
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  const faces: [number[], number[], number[]][] = [ // normal, u axis, v axis
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
  ];
  const half = [x / 2, y / 2, z / 2];
  for (const [n, u, v] of faces) {
    const base = positions.length / 3;
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      positions.push(...[0, 1, 2].map((k) => (n[k]! + su! * u[k]! + sv! * v[k]!) * half[k]! + (k === 1 ? y / 2 : 0)));
      normals.push(...n);
      uvs.push((su! + 1) / 2, (1 - sv!) / 2);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const accessor = (type: "VEC2" | "VEC3", array: Float32Array) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const primitive = document.createPrimitive()
    .setAttribute("POSITION", accessor("VEC3", new Float32Array(positions))).setAttribute("NORMAL", accessor("VEC3", new Float32Array(normals)))
    .setAttribute("TEXCOORD_0", accessor("VEC2", new Float32Array(uvs)))
    .setAttribute("COLOR_0", document.createAccessor().setType("VEC4").setArray(new Uint8Array((positions.length / 3) * 4).fill(255)).setNormalized(true).setBuffer(buffer))
    .setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint16Array(indices)).setBuffer(buffer))
    .setMaterial(document.createMaterial("stone").setBaseColorFactor([0.6, 0.58, 0.55, 1]).setRoughnessFactor(0.8).setMetallicFactor(0));
  document.createScene().addChild(document.createNode("block").setMesh(document.createMesh("block").addPrimitive(primitive))
    .addChild(document.createNode("socket.top").setTranslation([0, y, 0])));
  return new NodeIO().writeBinary(document);
}

const triangleCount = (document: Document) => document.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).reduce((sum, p) => sum + (p.getIndices()?.getCount() ?? 0) / 3, 0);

test("the high-to-low operations make a detailed source, a budget mesh and a TEXCOORD_1 object-space bake", {
  skip: !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set", timeout: 600000,
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "asset-high-to-low-"));
  try {
    const io = new NodeIO();
    const read = async (asset: Parameters<typeof resolveAssetObject>[1]) => io.readBinary(new Uint8Array(await resolveAssetObject(root, asset)));
    const mesh = (await storeAssetObject(root, { bytes: await box([1.0, 0.5, 0.4]), kind: "scene", mediaType: "model/gltf-binary" })).asset;

    const source = await runHighToLow(root, "source", { parameters: { material: "stone", seed: 7, amplitude: 0.006, edge: 0.02 }, inputs: { mesh } });
    const sourceDocument = await read(source.asset);
    assert.ok(triangleCount(sourceDocument) > 2000, `a detailed source: ${triangleCount(sourceDocument)} triangles`);
    const relief = (source.observations.relief as Record<string, { min: number; max: number }>)["block"]!;
    assert.ok(relief.min < -0.002 && relief.max > 0, `the stone relief displaces both ways: ${JSON.stringify(relief)}`);

    const simplified = await runHighToLow(root, "simplify", { parameters: { triangles: 120 }, inputs: { mesh: source.asset } });
    const game = await read(simplified.asset);
    assert.ok(triangleCount(game) <= 124 && triangleCount(game) >= 60, `the budget, within its tolerance: ${triangleCount(game)}`);

    const baked = await runHighToLow(root, "bake", { parameters: { size: 64 }, inputs: { source: source.asset, mesh: simplified.asset } });
    const document = await read(baked.asset);
    const primitive = document.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
    assert.deepEqual(primitive.listSemantics().sort(), ["COLOR_0", "NORMAL", "POSITION", "TEXCOORD_0", "TEXCOORD_1"], "both UV sets and the colours, no tangents");
    const [material] = document.getRoot().listMaterials();
    assert.equal(material!.getName(), "stone", "the game mesh keeps its own material");
    assert.equal(material!.getNormalTextureInfo()!.getTexCoord(), 1);
    assert.equal(material!.getOcclusionTextureInfo()!.getTexCoord(), 1);
    assert.ok(document.getRoot().listNodes().some((node) => node.getName() === "socket.top"), "sockets ride along");
    // The object-space map in glTF's frame: the box's top (a fifth of its area) reads +Y.
    const normal = decodePng(material!.getNormalTexture()!.getImage()!);
    assert.equal(normal.width, 64);
    let up = 0;
    for (let i = 0; i < normal.width * normal.height; i += 1) if (normal.pixels[i * 4 + 1]! > 0.9 * 255) up += 1;
    assert.ok(up / (normal.width * normal.height) > 0.08, `texels facing up: ${up}`);
    const occlusion = decodePng(material!.getOcclusionTexture()!.getImage()!);
    const mean = Array.from({ length: occlusion.width * occlusion.height }, (_, i) => occlusion.pixels[i * 4]!).reduce((a, b) => a + b, 0) / (occlusion.width * occlusion.height);
    assert.ok(mean > 150 && mean < 255, `occlusion darkens the chips and fractures a little: mean ${mean}`);

    // A rerun of the same chain is a cache hit; the workflow entries execute the same stage.
    assert.equal((await runHighToLow(root, "bake", { parameters: { size: 64 }, inputs: { source: source.asset, mesh: simplified.asset } })).status, "hit");
    const { registrations } = await highToLowWorkflowEntries();
    const simplify = registrations.find((registration) => registration.operation.id === "mesh.high-to-low.simplify")!;
    const result = await simplify.execute(root, { parameters: { triangles: 120 }, inputs: { mesh: source.asset } });
    assert.equal((result.outputs.mesh as { sha256: string }).sha256, simplified.asset.sha256, "the workflow node builds the same bytes");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
