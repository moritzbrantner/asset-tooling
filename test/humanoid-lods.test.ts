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
import { bodySurface, budgetPiece, garmentDrop, HUMANOID_LOD4_TRIANGLES_PER_M2, humanoidPieceLevels, levelDocument, pixelAtSwitch, standoffBeyond } from "../scripts/humanoid-lods.ts";
import { GARMENT_LOD0_TRIANGLES, GARMENT_MESHES, HUMANOID_FIGURE_BUDGETS } from "../scripts/humanoid-clothing-library.ts";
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

test("a piece's near levels halve and its far levels keep a surface density over LOD0's vertices", async () => {
  const { document } = await limb();
  const built = humanoidPieceLevels(document, { figure: "male" });
  assert.equal(built.lod0, 768);
  assert.deepEqual(built.levels.map((level) => level.level), ["lod1", "lod2", "lod3", "lod4", "impostor"]);
  let previous = built.lod0;
  for (const level of built.levels) {
    if (level.level === "lod1" || level.level === "lod2" || level.level === "lod3") {
      const band = LOD_LEVEL_SHARES[level.level];
      assert.ok(level.triangles / built.lod0 >= band.min && level.triangles / built.lod0 <= band.max, `${level.level}: ${level.triangles}`);
      assert.ok(level.triangles > 0 && level.triangles <= previous / 2, `${level.level} halves`);
    } else if (level.level === "lod4" || level.level === "impostor") {
      assert.ok(level.triangles > 0 && level.triangles <= Math.max(Math.floor(previous / 2), built.density[level.level]), `${level.level} stays within its density allowance`);
    }
    assert.ok([...level.meshes.get(0)![0]!].every((index) => index < 400));
    previous = level.triangles;
  }
  // Surface area of the tube's 16-sided cross-section times its 1 m length.
  const [lod4, impostor] = built.levels.slice(3);
  const area = 16 * 2 * 0.1 * Math.sin(Math.PI / 16);
  assert.equal(built.density.lod4, Math.round(area * HUMANOID_LOD4_TRIANGLES_PER_M2) + 1);
  assert.equal(built.density.impostor, Math.round(area * HUMANOID_LOD4_TRIANGLES_PER_M2 / 2) + 1);
  assert.ok(lod4!.triangles > built.levels[2]!.triangles / 2, "the density can take precedence over halving");
  assert.ok(impostor!.triangles <= built.density.impostor);
  assert.deepEqual(built.meshTriangles.limb, [built.lod0, ...built.levels.map((level) => level.triangles)]);
});

test("a piece dropped from lod4 on leaves those levels empty; a garment under a pixel from the body drops only if it hides nothing", async () => {
  const { document } = await limb();
  const dropped = humanoidPieceLevels(document, { dropFrom: "lod4" });
  assert.deepEqual(dropped.levels.map((level) => level.triangles).slice(3), [0, 0]);
  assert.deepEqual(dropped.levels.map((level) => level.borders).slice(3), ["dropped", "dropped"]);
  assert.ok(dropped.levels[2]!.triangles > 0);
  // A sleeve 1 cm over a 0.1 m limb stands well under one pixel (3.4 cm where lod4 starts); 10 cm off it does not.
  const body = bodySurface(renamed((await limb()).document, "body.forearms"));
  const sleeve = (await limb(0.11)).document, cape = (await limb(0.2)).document;
  assert.ok(pixelAtSwitch("lod4") > 0.034 && pixelAtSwitch("lod4") < 0.035);
  assert.equal(standoffBeyond(sleeve, body, pixelAtSwitch("lod4")), 0);
  assert.equal(standoffBeyond(cape, body, pixelAtSwitch("lod4")), 1);
  assert.equal(garmentDrop(sleeve, { hides: [], body }).dropFrom, "lod4");
  assert.equal(garmentDrop(sleeve, { hides: ["body.forearms"], body }).dropFrom, undefined, "a garment that hides a region never drops");
  assert.equal(garmentDrop(cape, { hides: [], body }).dropFrom, undefined);
  const { json } = indexOnlyLevelsGltf(unpackGlb((await limb()).glb).json, dropped.levels, { uri: "limb.lods.bin" });
  assert.deepEqual(json.scenes.slice(3).map((scene: { nodes: number[] }) => scene.nodes.map((index) => json.nodes[index].name)), [["Armature"], ["Armature"]]);
});

/** `document` with its mesh node renamed (a body region). */
function renamed(document: Document, name: string) {
  for (const node of document.getRoot().listNodes()) if (node.getMesh()) node.setName(name);
  return document;
}

test("the levels glTF has a scene per level over LOD0's rig and vertex accessors, and only its own indices", async () => {
  const { document, glb } = await limb();
  const built = humanoidPieceLevels(document);
  const lod0 = unpackGlb(glb).json;
  const { json, bin } = indexOnlyLevelsGltf(lod0, built.levels, { uri: "limb.lods.bin" });
  assert.deepEqual(json.scenes.map((scene: { name: string }) => scene.name), ["lod1", "lod2", "lod3", "lod4", "impostor"]);
  assert.equal(json.scene, 0);
  assert.deepEqual(json.buffers, [...lod0.buffers, { byteLength: bin.byteLength, uri: "limb.lods.bin" }]);
  assert.deepEqual(json.nodes.map((node: { name: string }) => node.name), ["upper", "lower", "Armature", "limb.lod1", "limb.lod2", "limb.lod3", "limb.lod4", "limb.impostor"]);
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
    assert.deepEqual(loaded.getRoot().listScenes().map((scene) => scene.getName()), ["lod1", "lod2", "lod3", "lod4", "impostor"]);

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

test("silhouette GLBs omit a fully dropped mesh while retaining the other mesh and the rig", async () => {
  const { document } = await limb();
  const root = document.getRoot();
  const trim = document.createMesh("trim").addPrimitive(root.listMeshes()[0]!.listPrimitives()[0]!.clone());
  root.listScenes()[0]!.addChild(document.createNode("trim").setMesh(trim).setSkin(root.listSkins()[0]!).setWeights([0.5])
    .addChild(document.createNode("marker")));
  const level = await levelDocument(document, {
    name: "lod4",
    meshes: new Map([[0, [new Uint32Array([0, 16, 1])]], [1, [new Uint32Array()]]]),
  });
  const { json } = unpackGlb(await new NodeIO().writeBinary(level));
  assert.deepEqual(json.meshes.map((mesh: { name: string }) => mesh.name), ["limb"]);
  assert.equal(json.accessors[json.meshes[0].primitives[0].indices].count, 3);
  assert.deepEqual(json.skins[0].joints.map((index: number) => json.nodes[index].name), ["upper", "lower"]);
  const trimNode = json.nodes.find((node: { name: string }) => node.name === "trim");
  assert.equal(trimNode.mesh, undefined);
  assert.equal(trimNode.skin, undefined);
  assert.equal(trimNode.weights, undefined);
  assert.equal(json.nodes[trimNode.children[0]].name, "marker");
  assert.equal(trim.listPrimitives().length, 1);
});

test("a piece over its full-detail budget is simplified to it and compacted; its skin, UVs and morph target stay per vertex", async () => {
  const { document } = await limb();
  const kept = await budgetPiece(document, 300);
  assert.equal(kept.authored, 768);
  assert.ok(kept.triangles <= 300 && kept.triangles > 100, `${kept.triangles}`);
  const primitive = document.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
  const count = primitive.getAttribute("POSITION")!.getCount();
  assert.ok(count < 400, "unused vertices are compacted away");
  for (const semantic of ["NORMAL", "TEXCOORD_0", "JOINTS_0", "WEIGHTS_0"]) assert.equal(primitive.getAttribute(semantic)!.getCount(), count, semantic);
  assert.equal(primitive.listTargets()[0]!.getAttribute("POSITION")!.getCount(), count);
  assert.equal(primitive.getIndices()!.getCount() / 3, kept.triangles);
  assert.ok([...primitive.getIndices()!.getArray()!].every((index) => index < count));
  // Within the budget, a piece is left as it is.
  const { document: small } = await limb();
  assert.deepEqual(await budgetPiece(small, 1000), { budget: 1000, authored: 768, triangles: 768, errorM: 0 });
});

test("every garment mesh has a full-detail ceiling, and the plate and the Ranger stay near a player's budget", () => {
  for (const mesh of GARMENT_MESHES) assert.ok(GARMENT_LOD0_TRIANGLES[mesh.id] > 0, mesh.id);
  // The man's body without the regions the outfit hides (#1001's report): the head and neck under plate, head and hands under the Ranger.
  const warden = 4630 + ["plate.helm", "plate.cuirass", "tabard", "plate.pauldrons", "plate.vambraces", "plate.gauntlets", "plate.legs", "plate.sabatons"]
    .reduce((sum, id) => sum + GARMENT_LOD0_TRIANGLES[id as keyof typeof GARMENT_LOD0_TRIANGLES], 0);
  const ranger = 7976 + ["ranger.hood", "ranger.tunic", "ranger.pauldron", "ranger.bracers", "ranger.belts", "ranger.trousers", "ranger.boots"]
    .reduce((sum, id) => sum + GARMENT_LOD0_TRIANGLES[id as keyof typeof GARMENT_LOD0_TRIANGLES], 0);
  for (const total of [warden, ranger]) assert.ok(Math.abs(total - HUMANOID_FIGURE_BUDGETS.player) <= 0.05 * HUMANOID_FIGURE_BUDGETS.player, `${total}`);
});

test("the budget compacts zones split from one primitive (shared accessors and morph targets) each on its own", async () => {
  const { document } = await limb();
  const mesh = document.getRoot().listMeshes()[0]!, first = mesh.listPrimitives()[0]!, indices = first.getIndices()!.getArray()!;
  const second = first.clone();
  mesh.addPrimitive(second);
  const half = Math.floor(indices.length / 6) * 3, buffer = document.getRoot().listBuffers()[0]!;
  first.setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint32Array(indices.slice(0, half))).setBuffer(buffer));
  second.setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint32Array(indices.slice(half))).setBuffer(buffer));
  await budgetPiece(document, 300);
  for (const primitive of mesh.listPrimitives()) {
    const count = primitive.getAttribute("POSITION")!.getCount(), delta = primitive.listTargets()[0]!.getAttribute("POSITION")!;
    assert.equal(delta.getCount(), count);
    assert.ok([...delta.getArray()!].every(Number.isFinite));
    assert.ok([...primitive.getIndices()!.getArray()!].every((index) => index < count));
  }
});
