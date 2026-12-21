// The Blender-readable copy (src/blender-readable-gltf.ts, #142): KTX2 textures become PNGs of their stored values,
// quantized geometry becomes float, neutral morph targets drop only when they cannot change the shape, and clips from a
// separate library bind to the figure by node name.
import test from "node:test";
import assert from "node:assert/strict";
import { Document } from "@gltf-transform/core";
import { KHRMeshQuantization } from "@gltf-transform/extensions";
import { validateBytes } from "gltf-validator";
import { kitGltfIO, makeBlenderReadable } from "../src/blender-readable-gltf.ts";
import { decodePng } from "../src/lod-bake.ts";
import { cards, halfAlpha } from "./fixtures/alpha-coverage/cards.ts";

/** A one-triangle figure: mesh node "body" skinned to nothing, under a "hip" joint node that clips can animate. */
function figure(options: { quantized?: boolean; morphWeight?: number } = {}) {
  const document = new Document();
  const buffer = document.createBuffer();
  const positions = options.quantized
    ? document.createAccessor().setType("VEC3").setArray(new Int16Array([0, 0, 0, 32767, 0, 0, 0, 32767, 0])).setNormalized(true)
    : document.createAccessor().setType("VEC3").setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]));
  if (options.quantized) document.createExtension(KHRMeshQuantization).setRequired(true);
  const primitive = document.createPrimitive().setAttribute("POSITION", positions.setBuffer(buffer));
  const mesh = document.createMesh("body").addPrimitive(primitive);
  if (options.morphWeight !== undefined) {
    const target = document.createPrimitiveTarget("smile").setAttribute("POSITION",
      document.createAccessor().setType("VEC3").setArray(new Float32Array([0, 0, 0.1, 0, 0, 0, 0, 0, 0])).setBuffer(buffer));
    primitive.addTarget(target);
    mesh.setWeights([options.morphWeight]);
  }
  const hip = document.createNode("hip").addChild(document.createNode("body").setMesh(mesh));
  document.createScene().addChild(hip);
  return document;
}

/** A clip library: "Wave" rotates "hip" (normalized int16 quaternions) and "tail", which the figure lacks. */
function library() {
  const document = new Document();
  const buffer = document.createBuffer();
  const times = document.createAccessor().setType("SCALAR").setArray(new Float32Array([0, 1])).setBuffer(buffer);
  const animation = document.createAnimation("Wave");
  for (const name of ["hip", "tail"]) {
    const rotations = document.createAccessor().setType("VEC4").setNormalized(true).setBuffer(buffer)
      .setArray(new Int16Array([0, 0, 0, 32767, 0, 23170, 0, 23170]));
    const sampler = document.createAnimationSampler().setInput(times).setOutput(rotations);
    animation.addSampler(sampler).addChannel(document.createAnimationChannel()
      .setTargetNode(document.createNode(name)).setTargetPath("rotation").setSampler(sampler));
  }
  document.createAnimation("Other").addChannel(document.createAnimationChannel()
    .setTargetNode(document.getRoot().listNodes()[0]!).setTargetPath("translation")
    .setSampler(document.createAnimationSampler().setInput(times)
      .setOutput(document.createAccessor().setType("VEC3").setArray(new Float32Array(6)).setBuffer(buffer))));
  return document;
}

test("KTX2 textures become PNGs of their stored RGBA and the delivery extensions go", async () => {
  const document = cards([[0, 1]], await halfAlpha());
  const report = await makeBlenderReadable(document);
  assert.deepEqual(report, { transcodedTextures: 1, droppedExtensions: ["KHR_texture_basisu"], droppedMorphTargets: 0, attachedClips: [] });
  const texture = document.getRoot().listTextures()[0]!;
  assert.equal(texture.getMimeType(), "image/png");
  const { width, height, pixels } = decodePng(texture.getImage()!);
  assert.deepEqual([width, height], [16, 16]);
  // The fixture's left half is opaque, its right half transparent (UASTC is lossy only in colour, not this alpha step).
  assert.ok(pixels[3]! > 250 && pixels[(width - 1) * 4 + 3]! < 5, "alpha survives the transcode");
  const io = await kitGltfIO();
  const bytes = await io.writeBinary(document);
  const validation = await validateBytes(bytes, { format: "glb", writeTimestamp: false });
  assert.equal(validation.issues.numErrors, 0);
  assert.equal(JSON.stringify(validation.info.extensionsUsed ?? []), "[]");
  // Decoding is deterministic: a second copy writes identical bytes.
  const again = cards([[0, 1]], await halfAlpha());
  await makeBlenderReadable(again);
  assert.deepEqual(await io.writeBinary(again), bytes);
});

test("quantized positions become float and KHR_mesh_quantization is dropped", async () => {
  const document = figure({ quantized: true });
  const report = await makeBlenderReadable(document);
  assert.deepEqual(report.droppedExtensions, ["KHR_mesh_quantization"]);
  const position = document.getRoot().listMeshes()[0]!.listPrimitives()[0]!.getAttribute("POSITION")!;
  assert.ok(position.getArray() instanceof Float32Array);
  assert.ok(Math.abs(position.getElement(1, [])[0]! - 1) < 1e-4);
  assert.equal(document.getRoot().listExtensionsUsed().length, 0);
});

test("neutral morph targets drop; a nonzero weight or a weights clip refuses", async () => {
  const neutral = figure({ morphWeight: 0 });
  assert.equal((await makeBlenderReadable(neutral, { morphTargets: "drop-neutral" })).droppedMorphTargets, 1);
  assert.equal(neutral.getRoot().listMeshes()[0]!.listPrimitives()[0]!.listTargets().length, 0);
  assert.deepEqual(neutral.getRoot().listMeshes()[0]!.getWeights(), []);
  // Absent keeps them.
  const kept = figure({ morphWeight: 0 });
  await makeBlenderReadable(kept);
  assert.equal(kept.getRoot().listMeshes()[0]!.listPrimitives()[0]!.listTargets().length, 1);
  await assert.rejects(makeBlenderReadable(figure({ morphWeight: 0.5 }), { morphTargets: "drop-neutral" }), /nonzero morph weights/);
  const node = figure({ morphWeight: 0 });
  node.getRoot().listNodes().find((n) => n.getName() === "body")!.setWeights([1]);
  await assert.rejects(makeBlenderReadable(node, { morphTargets: "drop-neutral" }), /nonzero morph weights/);
  const animated = figure({ morphWeight: 0 });
  const buffer = animated.getRoot().listBuffers()[0]!;
  const sampler = animated.createAnimationSampler()
    .setInput(animated.createAccessor().setType("SCALAR").setArray(new Float32Array([0])).setBuffer(buffer))
    .setOutput(animated.createAccessor().setType("SCALAR").setArray(new Float32Array([1])).setBuffer(buffer));
  animated.createAnimation("Smile").addSampler(sampler).addChannel(animated.createAnimationChannel()
    .setTargetNode(animated.getRoot().listNodes().find((n) => n.getName() === "body")!).setTargetPath("weights").setSampler(sampler));
  await assert.rejects(makeBlenderReadable(animated, { morphTargets: "drop-neutral" }), /animates morph weights/);
});

test("clips bind by node name as float keys, skip absent nodes and refuse what cannot bind", async () => {
  const document = figure();
  const report = await makeBlenderReadable(document, { clips: { document: library(), names: ["Wave"] } });
  assert.deepEqual(report.attachedClips, [{ name: "Wave", channels: 1, skippedChannels: 1 }]);
  const [wave] = document.getRoot().listAnimations();
  assert.equal(wave!.getName(), "Wave");
  const channel = wave!.listChannels()[0]!;
  assert.equal(channel.getTargetNode()!.getName(), "hip");
  const output = channel.getSampler()!.getOutput()!;
  assert.ok(output.getArray() instanceof Float32Array && !output.getNormalized());
  assert.ok(Math.abs(output.getElement(1, [])[1]! - Math.SQRT1_2) < 1e-4, "normalized int16 decoded");
  // Only the named clip is attached.
  assert.equal(document.getRoot().listAnimations().length, 1);
  await assert.rejects(makeBlenderReadable(figure(), { clips: { document: library(), names: ["Missing"] } }), /exactly once/);
  const tailOnly = library();
  tailOnly.getRoot().listAnimations()[0]!.listChannels()[0]!.getTargetNode()!.setName("elsewhere");
  await assert.rejects(makeBlenderReadable(figure(), { clips: { document: tailOnly, names: ["Wave"] } }), /targets no node/);
  const twice = figure();
  twice.getRoot().listScenes()[0]!.addChild(twice.createNode("hip"));
  await assert.rejects(makeBlenderReadable(twice, { clips: { document: library(), names: ["Wave"] } }), /not unique/);
});
