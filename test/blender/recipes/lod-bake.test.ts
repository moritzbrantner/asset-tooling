import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { Document, NodeIO } from "@gltf-transform/core";
import { storeAssetObject } from "../../../src/asset-store.js";
import { bakeLodLevels, decodePng, LOD_BAKE_EXTRAS } from "../../../src/lod-bake.js";

const SLOPE = Math.atan(0.2);
const ALBEDO = [0.8, 0.2, 0.1] as const;

/** A 2 x 2 m mesh at the origin from quads (four corners each, flat normals), one material. */
function quads(corners: number[][][], material: { colour: readonly number[]; roughness: number; doubleSided?: boolean }) {
  const document = new Document(), buffer = document.createBuffer();
  const positions: number[] = [], normals: number[] = [], indices: number[] = [];
  for (const quad of corners) {
    const [a, b, c] = quad as [number[], number[], number[]];
    const e = b.map((v, k) => v - a[k]!), f = c.map((v, k) => v - a[k]!);
    const n = [e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!], length = Math.hypot(...n);
    const base = positions.length / 3;
    for (const corner of quad) { positions.push(...corner); normals.push(...n.map((v) => v / length)); }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const primitive = document.createPrimitive()
    .setAttribute("POSITION", document.createAccessor().setType("VEC3").setArray(new Float32Array(positions)).setBuffer(buffer))
    .setAttribute("NORMAL", document.createAccessor().setType("VEC3").setArray(new Float32Array(normals)).setBuffer(buffer))
    .setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint32Array(indices)).setBuffer(buffer))
    .setMaterial(document.createMaterial("stone").setBaseColorFactor([material.colour[0]!, material.colour[1]!, material.colour[2]!, 1]).setRoughnessFactor(material.roughness).setMetallicFactor(0).setDoubleSided(material.doubleSided ?? false));
  document.createScene().addChild(document.createNode("piece").setMesh(document.createMesh("piece").addPrimitive(primitive)));
  return new NodeIO().writeBinary(document);
}

test("lod_bake.py bakes LOD0's object-space normal (glTF Y up), base colour and ORM onto the level's own UVs", {
  skip: !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set", timeout: 180000,
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "asset-lod-bake-"));
  try {
    // LOD0: a low ridge along X, its slopes facing +Z and -Z; the level: the flat square under it, counter-clockwise from +Y.
    const h = 0.2;
    const high = await quads([
      [[-1, 0, 1], [1, 0, 1], [1, h, 0], [-1, h, 0]],
      [[-1, h, 0], [1, h, 0], [1, 0, -1], [-1, 0, -1]],
    ], { colour: ALBEDO, roughness: 0.6 });
    const low = await quads([[[-1, 0, 1], [1, 0, 1], [1, 0, -1], [-1, 0, -1]]], { colour: [1, 1, 1], roughness: 1 });
    const store = async (bytes: Uint8Array) => (await storeAssetObject(root, { bytes, kind: "scene", mediaType: "model/gltf-binary" })).asset;
    const { levels, pages } = await bakeLodLevels(root, {
      material: "test-baked", workspace: path.join(root, "bake"),
      jobs: [{ key: "test.ridge", level: "lod1", variant: "lod1", size: 64, high: await store(high), low: await store(low) }],
    });
    assert.deepEqual(pages, [{ material: "test-baked", edge: 64, used: 1, doubleSided: false }], "one 64 px level makes a 64 px page, single-sided as the level is");
    const edge = pages[0]!.edge;
    const [level] = levels;
    assert.equal(level!.bakedVariant, "lod1.baked");
    assert.deepEqual(level!.cell, { page: 0, x: 0, y: 0, edge: 64 });
    const material = level!.document.getRoot().listMaterials()[0]!;
    assert.equal(material.getName(), "test-baked");
    assert.deepEqual(material.getExtras(), LOD_BAKE_EXTRAS);
    assert.equal(material.getOcclusionTexture(), material.getMetallicRoughnessTexture());
    const primitive = level!.document.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
    assert.equal(primitive.getAttribute("TANGENT"), null);
    assert.ok(primitive.getAttribute("COLOR_0"));

    const [normal, colour, orm] = [material.getNormalTexture(), material.getBaseColorTexture(), material.getMetallicRoughnessTexture()].map((texture) => decodePng(texture!.getImage()!)) as [ReturnType<typeof decodePng>, ReturnType<typeof decodePng>, ReturnType<typeof decodePng>];
    // Sample at every triangle's centroid, by its side of the ridge.
    const position = primitive.getAttribute("POSITION")!, uv = primitive.getAttribute("TEXCOORD_0")!, indices = primitive.getIndices()!;
    let checked = 0;
    for (let t = 0; t < indices.getCount(); t += 3) {
      const corners = [0, 1, 2].map((k) => indices.getScalar(t + k));
      const p = [0, 1, 2].map((axis) => corners.reduce((sum, i) => sum + position.getElement(i, [0, 0, 0])[axis]!, 0) / 3);
      const q = [0, 1].map((axis) => corners.reduce((sum, i) => sum + uv.getElement(i, [0, 0])[axis]!, 0) / 3);
      if (Math.abs(p[2]!) < 0.15) continue; // the ridge itself
      const texel = (Math.floor(q[1]! * edge) * edge + Math.floor(q[0]! * edge)) * 4;
      const n = [0, 1, 2].map((k) => normal.pixels[texel + k]! / 255 * 2 - 1);
      const expected = [0, Math.cos(SLOPE), Math.sign(p[2]!) * Math.sin(SLOPE)];
      for (let k = 0; k < 3; k += 1) assert.ok(Math.abs(n[k]! - expected[k]!) < 0.03, `normal ${n} at z ${p[2]} is not ${expected}`);
      const srgb = ALBEDO.map((c) => Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)));
      for (let k = 0; k < 3; k += 1) assert.ok(Math.abs(colour.pixels[texel + k]! - srgb[k]!) <= 3, `colour ${colour.pixels.subarray(texel, texel + 3)} is not ${srgb}`);
      assert.deepEqual([...orm.pixels.subarray(texel, texel + 3)].map((v, k) => Math.abs(v - [255, 153, 0][k]!) <= 2), [true, true, true]);
      checked += 1;
    }
    assert.ok(checked >= 1, "no triangle away from the ridge to check");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a baked level draws from both sides where the level it replaces does (render-engine#348)", {
  skip: !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set", timeout: 180000,
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "asset-lod-bake-"));
  try {
    // An open relief shell, as a crag face module is: double-sided, so its back shows from behind.
    const shell = [[[-1, 0, 1], [1, 0, 1], [1, 0.2, 0], [-1, 0.2, 0]], [[-1, 0.2, 0], [1, 0.2, 0], [1, 0, -1], [-1, 0, -1]]];
    const store = async (bytes: Uint8Array) => (await storeAssetObject(root, { bytes, kind: "scene", mediaType: "model/gltf-binary" })).asset;
    const { levels, pages } = await bakeLodLevels(root, {
      material: "test-baked", workspace: path.join(root, "bake"),
      jobs: [{ key: "test.shell", level: "lod1", variant: "lod1", size: 32, high: await store(await quads(shell, { colour: ALBEDO, roughness: 0.6, doubleSided: true })),
        low: await store(await quads([[[-1, 0, 1], [1, 0, 1], [1, 0, -1], [-1, 0, -1]]], { colour: [1, 1, 1], roughness: 1, doubleSided: true })) }],
    });
    assert.equal(pages[0]!.doubleSided, true);
    assert.equal(levels[0]!.document.getRoot().listMaterials()[0]!.getDoubleSided(), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
