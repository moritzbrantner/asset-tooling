import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, type InstancedMesh } from "@gltf-transform/extensions";
import { composePublishedScene } from "../scripts/compose-published-scene.ts";
import { exportAssetBundle, GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.ts";
import { packAssetBundle } from "../src/asset-bundle-pack.ts";
import { storeAssetObject } from "../src/asset-store.ts";
import { sha256Bytes } from "../src/hash.ts";

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const temporary: string[] = [];
afterEach(async () => {
  await Promise.all(temporary.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function fixture(names: string[]) {
  const directory = await mkdtemp(path.join(tmpdir(), "compose-published-scene-"));
  temporary.push(directory);
  const base = new Document();
  const parent = base.createNode("Tile").setTranslation([100, 0, 0]);
  base.createScene().addChild(parent);
  for (const name of names) parent.addChild(base.createNode(name).setTranslation([0, 10, 0]).setExtras({ keep: true }));
  const [basePath, bindingsPath, outputPath, receiptPath] = ["base.glb", "bindings.json", "out.glb", "receipt.json"]
    .map((file) => path.join(directory, file)) as [string, string, string, string];
  await io.write(basePath, base);
  return { directory, basePath, outputPath, receiptPath,
    async run(bindings: unknown) {
      await writeFile(bindingsPath, JSON.stringify(bindings));
      return composePublishedScene(basePath, directory, bindingsPath, outputPath, receiptPath);
    },
  };
}

function model() {
  const document = new Document();
  const buffer = document.createBuffer();
  const position = document.createAccessor().setBuffer(buffer).setType("VEC3").setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]));
  const primitive = document.createPrimitive().setAttribute("POSITION", position);
  const mesh = document.createMesh("Authored mesh").addPrimitive(primitive);
  const origin = document.createNode("Authored root").setTranslation([3, 0, 0]);
  document.createScene().addChild(origin);
  return { document, buffer, primitive, mesh, origin };
}

describe("compose-published-scene", () => {
  test("instances each transformed mesh leaf relative to its wrapper, sharing mesh data", async () => {
    const fixtureFiles = await fixture(["east", "west"]);
    const source = model();
    source.origin.addChild(source.document.createNode("High").setMesh(source.mesh).setTranslation([0, 2, 0]));
    source.origin.addChild(source.document.createNode("Low").setMesh(source.mesh).setTranslation([0, -2, 0]));
    const file = path.join(fixtureFiles.directory, "prop.gltf");
    await io.write(file, source.document);
    const placements = [[0, 0, 0, 0, 1, 1, 1], [6, 1, 8, Math.PI / 2, 2, 2, 2]];
    const bindings = ["east", "west"].map((node) => ({ node, path: "prop.gltf", placements }));
    const receipt = await fixtureFiles.run(bindings);
    expect(receipt.meshes).toBe(1);
    expect(receipt.assets[0]).toMatchObject({ instances: 4, path: "prop.gltf", sceneSha256: sha256Bytes(await readFile(file)) });
    const result = await io.read(fixtureFiles.outputPath);
    const east = result.getRoot().listNodes().find((node) => node.getName() === "east")!;
    expect(east.getExtras()).toEqual({ keep: true, publishedScene: "prop.gltf" });
    expect(east.getWorldTranslation()).toEqual([100, 10, 0]);
    const high = east.listChildren().find((node) => node.getName() === "High")!;
    const low = east.listChildren().find((node) => node.getName() === "Low")!;
    expect(high.getMesh()).toBe(low.getMesh());
    const translation = high.getExtension<InstancedMesh>("EXT_mesh_gpu_instancing")!.getAttribute("TRANSLATION")!;
    expect(translation.getElement(0, [0, 0, 0])).toEqual([3, 2, 0]);
    expect(translation.getElement(1, [0, 0, 0])).toEqual([6, 5, 2]);
    const first = await readFile(fixtureFiles.outputPath);
    await fixtureFiles.run(bindings);
    expect(await readFile(fixtureFiles.outputPath)).toEqual(first);
  });

  test("keeps independent skins and animation targets when attaching the same source twice", async () => {
    const fixtureFiles = await fixture(["first", "second"]);
    const { document, buffer, origin, primitive, mesh } = model();
    const joint = document.createNode("Joint");
    const skin = document.createSkin().setSkeleton(joint).addJoint(joint);
    primitive.setAttribute("JOINTS_0", document.createAccessor().setBuffer(buffer).setType("VEC4").setArray(new Uint16Array(12)));
    primitive.setAttribute("WEIGHTS_0", document.createAccessor().setBuffer(buffer).setType("VEC4")
      .setArray(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])));
    origin.addChild(document.createNode("Body").setMesh(mesh).setSkin(skin)).addChild(joint);
    const sampler = document.createAnimationSampler().setInput(document.createAccessor().setBuffer(buffer).setType("SCALAR").setArray(new Float32Array([0, 1])))
      .setOutput(document.createAccessor().setBuffer(buffer).setType("VEC3").setArray(new Float32Array([0, 0, 0, 0, 1, 0])));
    document.createAnimation("Raise").addSampler(sampler)
      .addChannel(document.createAnimationChannel().setSampler(sampler).setTargetNode(joint).setTargetPath("translation"));
    await io.write(path.join(fixtureFiles.directory, "figure.gltf"), document);
    await fixtureFiles.run(["first", "second"].map((node) => ({ node, path: "figure.gltf" })));
    const result = (await io.read(fixtureFiles.outputPath)).getRoot();
    const bodies = result.listNodes().filter((node) => node.getName() === "Body");
    const joints = bodies.map((body) => body.getSkin()!.listJoints()[0]!);
    expect(joints).toHaveLength(2);
    expect(joints[0]).not.toBe(joints[1]);
    expect(bodies[0]!.getMesh()).toBe(bodies[1]!.getMesh());
    expect(result.listAnimations().map((animation) => animation.listChannels()[0]!.getTargetNode())).toEqual(joints);
    expect(joints.map((node) => node.getWorldTranslation())).toEqual([[103, 10, 0], [103, 10, 0]]);
  });

  test("uses the verified selected closure of a published bundle", async () => {
    const fixtureFiles = await fixture(["published"]);
    const source = model();
    source.origin.addChild(source.document.createNode("Mesh").setMesh(source.mesh));
    const { asset } = await storeAssetObject(fixtureFiles.directory,
      { bytes: await io.writeBinary(source.document), kind: "scene", mediaType: "model/gltf-binary" });
    const bundle = path.join(fixtureFiles.directory, "kit");
    await exportAssetBundle(fixtureFiles.directory, bundle, {
      parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: [{ key: "prop", variant: "default" }] },
      inputs: { assets: [asset] },
    });
    const { ref } = await packAssetBundle(bundle);
    await writeFile(path.join(bundle, "export.ref.json"), JSON.stringify(ref));
    const bindings = [{ node: "published", path: "kit/scenes/prop/default.gltf" }];
    const receipt = await fixtureFiles.run(bindings);
    expect(receipt.assets[0]).toMatchObject({ instances: 1 });
    expect(receipt.assets[0]!.resources).toHaveLength(1);
    await writeFile(path.join(bundle, "manifest.json"), "{}");
    await expect(fixtureFiles.run(bindings)).rejects.toThrow("does not match content pin");
  });

  test("applies a published terrain material and its world repeat without copying the carrier mesh", async () => {
    const fixtureFiles = await fixture(["ground"]);
    const base = await io.read(fixtureFiles.basePath);
    const baseBuffer = base.createBuffer();
    const position = base.createAccessor().setBuffer(baseBuffer).setType("VEC3")
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 2]));
    const colour = base.createAccessor().setBuffer(baseBuffer).setType("VEC3")
      .setArray(new Uint8Array([220, 210, 200, 220, 210, 200, 220, 210, 200])).setNormalized(true);
    const target = base.getRoot().listNodes().find((node) => node.getName() === "ground")!;
    target.setMesh(base.createMesh("Consumer geometry").addPrimitive(base.createPrimitive()
      .setAttribute("POSITION", position).setAttribute("COLOR_0", colour)));
    await io.write(fixtureFiles.basePath, base);

    const source = model();
    const texels = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=", "base64");
    const image = source.document.createTexture("Published pixels").setMimeType("image/png").setImage(texels);
    const material = source.document.createMaterial("Forest").setBaseColorTexture(image).setRoughnessFactor(0.6)
      .setNormalTexture(image).setNormalScale(0.35).setAlphaMode("MASK").setAlphaCutoff(0.4);
    source.primitive.setMaterial(material).setAttribute("TEXCOORD_0", source.document.createAccessor()
      .setBuffer(source.buffer).setType("VEC2").setArray(new Float32Array([0, 0, 1, 0, 0, 1])));
    source.origin.addChild(source.document.createNode("Material carrier").setMesh(source.mesh));
    const { asset } = await storeAssetObject(fixtureFiles.directory,
      { bytes: await io.writeBinary(source.document), kind: "scene", mediaType: "model/gltf-binary" });
    const sampling = { stochastic: "hex", rotation: "free", weight: "height", latticeScaleRepeats: 1,
      macroMetres: 9, macroStrength: 0.18 };
    async function publishLayer(variant: string, samplingSettings?: Record<string, unknown>) {
      const descriptor = Buffer.from(JSON.stringify({ schema: "greyhaven-terrain-descriptor-v1",
        layers: [{ key: "forest", variant: "default", tileMetres: 2.5, sampling: samplingSettings }] }));
      const { asset: attachment } = await storeAssetObject(fixtureFiles.directory,
        { bytes: descriptor, kind: "descriptor", mediaType: "application/json" });
      const bundle = path.join(fixtureFiles.directory, variant);
      await exportAssetBundle(fixtureFiles.directory, bundle, {
        parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE,
          assets: [{ key: "forest", variant: "default", attachments: [{ name: "terrain-descriptor" }] }] },
        inputs: { assets: [asset], attachments: [attachment] },
      });
      const { ref } = await packAssetBundle(bundle);
      await writeFile(path.join(bundle, "export.ref.json"), JSON.stringify(ref));
      return { descriptor, bindings: [{ node: "ground", path: variant + "/scenes/forest/default.gltf", material: true }] };
    }
    const { descriptor, bindings } = await publishLayer("terrain", sampling);
    const receipt = await fixtureFiles.run(bindings);
    expect(receipt.assets[0]).toMatchObject({ instances: 0, materialBindings: 1, materialDescriptorSha256: sha256Bytes(descriptor) });
    const composed = (await io.read(fixtureFiles.outputPath)).getRoot();
    expect(composed.listMeshes()).toHaveLength(1);
    const ground = composed.listNodes().find((node) => node.getName() === "ground")!;
    expect(ground.listChildren()).toHaveLength(0);
    expect(ground.getExtras()).toMatchObject({ publishedMaterial: { tileMetres: 2.5, projection: "world-xz", sampling } });
    const surface = ground.getMesh()!.listPrimitives()[0]!;
    expect(surface.getAttribute("POSITION")!.getArray()).toEqual(position.getArray());
    expect(surface.getAttribute("COLOR_0")!.getArray()).toEqual(colour.getArray());
    expect(surface.getAttribute("TEXCOORD_0")!.getArray()).toEqual(new Float32Array([40, 0, 40.4, 0, 40, 0.8]));
    expect(surface.getMaterial()!.getRoughnessFactor()).toBe(0.6);
    expect(surface.getMaterial()!.getNormalScale()).toBe(0.35);
    expect(surface.getMaterial()!.getAlphaMode()).toBe("MASK");
    expect(surface.getMaterial()!.getAlphaCutoff()).toBe(0.4);
    expect(surface.getMaterial()!.getBaseColorTexture()!.getImage()).toEqual(new Uint8Array(texels));
    const legacy = await publishLayer("legacy");
    await fixtureFiles.run(legacy.bindings);
    const legacyGround = (await io.read(fixtureFiles.outputPath)).getRoot().listNodes().find(node => node.getName() === "ground")!;
    expect(legacyGround.getExtras().publishedMaterial).not.toHaveProperty("sampling");
    // A structured layer (cobble, setts: #1184) is a plain repeat that never hex-blends.
    const plain = { ...sampling, stochastic: "none", rotation: "none" };
    const structured = await publishLayer("structured", plain);
    await fixtureFiles.run(structured.bindings);
    const structuredGround = (await io.read(fixtureFiles.outputPath)).getRoot().listNodes().find(node => node.getName() === "ground")!;
    expect(structuredGround.getExtras().publishedMaterial).toMatchObject({ sampling: plain });
    const broken = await publishLayer("invalid", { ...sampling, macroMetres: 0 });
    await expect(fixtureFiles.run(broken.bindings)).rejects.toThrow("Invalid or unsupported terrain sampling fields");
  });

  test("refuses missing resources and mismatched local release pins before writing output", async () => {
    const fixtureFiles = await fixture(["missing"]);
    await writeFile(path.join(fixtureFiles.directory, "asset.gltf"), JSON.stringify({ asset: { version: "2.0" }, buffers: [{ uri: "asset.bin", byteLength: 4 }] }));
    const bindings = [{ node: "missing", path: "asset.gltf" }];
    await expect(fixtureFiles.run(bindings)).rejects.toThrow("asset.bin");
    await expect(readFile(fixtureFiles.outputPath)).rejects.toThrow("ENOENT");
    await writeFile(path.join(fixtureFiles.directory, "DIGESTS"), `asset.gltf ${"0".repeat(64)}\n`);
    await expect(fixtureFiles.run(bindings)).rejects.toThrow("Release digest mismatch");
    await expect(readFile(fixtureFiles.receiptPath)).rejects.toThrow("ENOENT");
  });
});
