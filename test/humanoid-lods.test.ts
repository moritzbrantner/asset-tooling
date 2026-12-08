// #995: index-only levels per humanoid piece (scripts/humanoid-lods.ts), the levels glTF beside LOD0
// (src/gltf-index-levels.ts) and the gltf-resources-v1 `levelsOf` entry that shares LOD0's vertex resource.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Accessor, Document, NodeIO } from "@gltf-transform/core";
import { exportAssetBundle, GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleGltf } from "../src/asset-bundle.ts";
import { storeAssetObject } from "../src/asset-store.ts";
import { indexOnlyLevelsGlb, indexOnlyLevelsGltf, unpackGlb } from "../src/gltf-index-levels.ts";
import { LOD_LEVEL_SHARES } from "../src/kit-lod-policy.ts";
import { humanoidPieceLevels } from "../scripts/humanoid-lods.ts";
import { simplifierReady } from "../scripts/skinned-lod.ts";

await simplifierReady();

/** A 1 m skinned tube on two joints (`upper`, `lower` at 0.5 m) with normals, UVs and one morph target, under `Armature`. */
async function limb(radius = 0.1) {
  const document = new Document();
  const buffer = document.createBuffer();
  const sides = 16, segments = 24, position: number[] = [], normal: number[] = [], uv: number[] = [], joints: number[] = [], weights: number[] = [], delta: number[] = [];
  for (let ring = 0; ring <= segments; ring += 1) {
    const y = ring / segments, lower = Math.min(Math.max((y - 0.4) / 0.2, 0), 1);
    for (let side = 0; side < sides; side += 1) {
      const angle = (side / sides) * Math.PI * 2, x = Math.cos(angle), z = Math.sin(angle);
      position.push(x * radius, y, z * radius); normal.push(x, 0, z); uv.push(side / sides, y); joints.push(0, lower ? 1 : 0, 0, 0); weights.push(1 - lower, lower, 0, 0); delta.push(x * 0.02, 0, z * 0.02);
    }
  }
  const indices: number[] = [];
  for (let ring = 0; ring < segments; ring += 1) for (let side = 0; side < sides; side += 1) {
    const a = ring * sides + side, b = ring * sides + ((side + 1) % sides);
    indices.push(a, a + sides, b, b, a + sides, b + sides);
  }
  const accessor = (type: Accessor.Type, values: number[], array: "f32" | "u16" = "f32") =>
    document.createAccessor().setType(type).setArray(array === "f32" ? new Float32Array(values) : new Uint16Array(values)).setBuffer(buffer);
  const primitive = document.createPrimitive()
    .setAttribute("POSITION", accessor(Accessor.Type.VEC3, position)).setAttribute("NORMAL", accessor(Accessor.Type.VEC3, normal))
    .setAttribute("TEXCOORD_0", accessor(Accessor.Type.VEC2, uv)).setAttribute("JOINTS_0", accessor(Accessor.Type.VEC4, joints, "u16"))
    .setAttribute("WEIGHTS_0", accessor(Accessor.Type.VEC4, weights)).setIndices(accessor(Accessor.Type.SCALAR, indices, "u16"))
    .addTarget(document.createPrimitiveTarget().setAttribute("POSITION", accessor(Accessor.Type.VEC3, delta)));
  const upper = document.createNode("upper"), lower = document.createNode("lower").setTranslation([0, 0.5, 0]);
  upper.addChild(lower);
  const skin = document.createSkin("limb").addJoint(upper).addJoint(lower).setSkeleton(upper)
    .setInverseBindMatrices(accessor(Accessor.Type.MAT4, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -0.5, 0, 1]));
  const armature = document.createNode("Armature").addChild(upper)
    .addChild(document.createNode("limb").setMesh(document.createMesh("limb").addPrimitive(primitive)).setSkin(skin));
  document.createScene("Scene").addChild(armature);
  return { document, glb: Buffer.from(await new NodeIO().writeBinary(document)) };
}

test("a piece's levels keep the policy's shares and halve, as index arrays over LOD0's vertices", async () => {
  const { document } = await limb();
  const built = humanoidPieceLevels(document);
  assert.equal(built.lod0, 768);
  let previous = built.lod0;
  for (const level of built.levels) {
    const band = LOD_LEVEL_SHARES[level.level as keyof typeof LOD_LEVEL_SHARES];
    assert.ok(level.triangles / built.lod0 >= band.min && level.triangles / built.lod0 <= band.max, `${level.level}: ${level.triangles}`);
    assert.ok(level.triangles <= previous / 2, `${level.level} halves`);
    assert.ok([...level.meshes.get(0)![0]!].every((index) => index < 400));
    previous = level.triangles;
  }
  assert.deepEqual(built.meshTriangles.limb, [built.lod0, ...built.levels.map((level) => level.triangles)]);
});

test("the levels glTF has a scene per level over LOD0's rig and vertex accessors, and only its own indices", async () => {
  const { document, glb } = await limb();
  const built = humanoidPieceLevels(document);
  const lod0 = unpackGlb(glb).json;
  const { json, bin } = indexOnlyLevelsGltf(lod0, built.levels, { uri: "limb.lods.bin" });
  assert.deepEqual(json.scenes.map((scene: { name: string }) => scene.name), ["lod1", "lod2", "lod3"]);
  assert.equal(json.scene, 0);
  assert.deepEqual(json.buffers, [...lod0.buffers, { byteLength: bin.byteLength, uri: "limb.lods.bin" }]);
  assert.deepEqual(json.nodes.map((node: { name: string }) => node.name), ["upper", "lower", "Armature", "limb.lod1", "limb.lod2", "limb.lod3"]);
  assert.deepEqual(json.nodes[2].children, [0], "the rig stays under Armature; the mesh nodes are scene roots");
  for (const [index, scene] of json.scenes.entries()) {
    const node = json.nodes[scene.nodes[1]];
    assert.equal(node.skin, 0);
    const primitive = json.meshes[node.mesh].primitives[0];
    assert.equal(json.accessors[primitive.indices].count, built.levels[index]!.triangles * 3);
    assert.equal(json.bufferViews[json.accessors[primitive.indices].bufferView].buffer, 1);
    assert.equal(json.bufferViews[json.accessors[primitive.attributes.POSITION].bufferView].buffer, 0, "vertex data stays in LOD0's buffer");
    assert.equal(primitive.targets.length, 1);
  }
});

test("gltf-resources-v1 `levelsOf` shares LOD0's resource, leaves LOD0's export unchanged and rejects levels of another LOD0", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "humanoid-lods-test-"));
  try {
    const store = async (bytes: Uint8Array) => (await storeAssetObject(directory, { bytes, kind: "scene", mediaType: "model/gltf-binary" })).asset;
    const { document, glb } = await limb();
    const levels = indexOnlyLevelsGlb(glb, humanoidPieceLevels(document).levels);
    const alone = path.join(directory, "alone"), both = path.join(directory, "both");
    await exportAssetBundle(directory, alone, { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: [{ key: "limb", variant: "male" }] }, inputs: { assets: [await store(glb)] } });
    const parameters = { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: [{ key: "limb", variant: "male" }, { key: "limb", variant: "male.lods", levelsOf: "male" }] };
    await exportAssetBundle(directory, both, { parameters, inputs: { assets: [await store(glb), await store(levels)] } });
    const manifest = JSON.parse(await readFile(path.join(both, "manifest.json"), "utf8"));
    const [lod0Entry, levelsEntry] = manifest.assets;
    assert.deepEqual(await readFile(path.join(both, lod0Entry.path)), await readFile(path.join(alone, lod0Entry.path)), "LOD0's scene is byte-identical");
    const lod0Bin = lod0Entry.resources[0];
    assert.ok(levelsEntry.resources.some((resource: { path: string }) => resource.path === lod0Bin.path), "the levels entry reads LOD0's .bin");
    assert.equal(levelsEntry.resources.length, 2);
    const levelsBin = levelsEntry.resources.find((resource: { path: string }) => resource.path !== lod0Bin.path);
    assert.ok(levelsBin.byteLength < lod0Bin.byteLength / 2, "the levels add only their indices");
    const read = await readAssetBundleGltf(both, manifest, "limb", "male.lods");
    const loaded = await new NodeIO().readJSON({ json: JSON.parse(read.gltf.toString("utf8")), resources: Object.fromEntries([...read.resources].map(([uri, bytes]) => [uri, new Uint8Array(bytes)])) });
    assert.deepEqual(loaded.getRoot().listScenes().map((scene) => scene.getName()), ["lod1", "lod2", "lod3"]);

    const other = await limb(0.12);
    const foreign = indexOnlyLevelsGlb(other.glb, humanoidPieceLevels(other.document).levels);
    await assert.rejects(exportAssetBundle(directory, path.join(directory, "bad"), { parameters, inputs: { assets: [await store(glb), await store(foreign)] } }),
      /does not start with LOD0's bufferViews and buffer/);
    await assert.rejects(exportAssetBundle(directory, path.join(directory, "missing"), {
      parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: [{ key: "limb", variant: "male.lods", levelsOf: "male" }] }, inputs: { assets: [await store(levels)] },
    }), /levelsOf must name another selected variant/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a level that leaves a primitive no triangle leaves it out and names the LOD0 primitives it keeps", async () => {
  const { glb } = await limb();
  const lod0 = unpackGlb(glb).json;
  const { json } = indexOnlyLevelsGltf(lod0, [
    { name: "lod1", meshes: new Map([[0, [new Uint32Array([0, 16, 1])]]]) },
    { name: "lod2", meshes: new Map([[0, [new Uint32Array(0)]]]) },
  ], { uri: "limb.lods.bin" });
  const lod1 = json.meshes.find((mesh: { name: string }) => mesh.name === "limb.lod1");
  assert.deepEqual(lod1.extras.lod0Primitives, [0]);
  assert.equal(json.meshes.some((mesh: { name: string }) => mesh.name === "limb.lod2"), false);
  assert.deepEqual(json.scenes[1].nodes.map((index: number) => json.nodes[index].name), ["Armature"], "no mesh node where nothing is left");
});
