// #896: lossless weld, pose sampling and index-only deformation-aware levels (scripts/skinned-lod.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { Accessor, Document } from "@gltf-transform/core";
import {
  readFloats,
  sampleClip,
  simplifierReady,
  simplifyIndexOnly,
  skinnedPositions,
  weldLossless,
  worldMatrices,
} from "../scripts/skinned-lod.ts";

await simplifierReady();

/**
 * A 1 m tube along +Y skinned to `upper` and `lower` (bending at 0.5 m), with normals, UVs and one morph target.
 * `split` gives every triangle its own three vertices, as an unwelded export does.
 */
function limb({ sides = 16, segments = 24, split = false } = {}) {
  const document = new Document();
  const buffer = document.createBuffer();
  const rings: { position: number[]; normal: number[]; uv: number[]; joints: number[]; weights: number[]; delta: number[] }[] = [];
  for (let ring = 0; ring <= segments; ring += 1) {
    const y = ring / segments;
    const lower = Math.min(Math.max((y - 0.4) / 0.2, 0), 1);
    for (let side = 0; side < sides; side += 1) {
      const angle = (side / sides) * Math.PI * 2;
      const normal = [Math.cos(angle), 0, Math.sin(angle)];
      rings.push({ position: [normal[0]! * 0.1, y, normal[2]! * 0.1], normal, uv: [side / sides, y], joints: [0, 1, 0, 0], weights: [1 - lower, lower, 0, 0], delta: [normal[0]! * 0.02, 0, normal[2]! * 0.02] });
    }
  }
  const triangles: number[] = [];
  for (let ring = 0; ring < segments; ring += 1) for (let side = 0; side < sides; side += 1) {
    const a = ring * sides + side, b = ring * sides + ((side + 1) % sides);
    triangles.push(a, a + sides, b, b, a + sides, b + sides);
  }
  const vertices = split ? triangles.map((index) => rings[index]!) : rings;
  const indices = split ? triangles.map((_, i) => i) : triangles;
  const accessor = (type: Accessor.Type, values: number[], array: "f32" | "u16" = "f32") =>
    document.createAccessor().setType(type).setArray(array === "f32" ? new Float32Array(values) : new Uint16Array(values)).setBuffer(buffer);
  const primitive = document.createPrimitive()
    .setAttribute("POSITION", accessor(Accessor.Type.VEC3, vertices.flatMap((v) => v.position)))
    .setAttribute("NORMAL", accessor(Accessor.Type.VEC3, vertices.flatMap((v) => v.normal)))
    .setAttribute("TEXCOORD_0", accessor(Accessor.Type.VEC2, vertices.flatMap((v) => v.uv)))
    .setAttribute("JOINTS_0", accessor(Accessor.Type.VEC4, vertices.flatMap((v) => v.joints), "u16"))
    .setAttribute("WEIGHTS_0", accessor(Accessor.Type.VEC4, vertices.flatMap((v) => v.weights)))
    .setIndices(document.createAccessor().setType(Accessor.Type.SCALAR).setArray(new Uint32Array(indices)).setBuffer(buffer))
    .addTarget(document.createPrimitiveTarget().setAttribute("POSITION", accessor(Accessor.Type.VEC3, vertices.flatMap((v) => v.delta))));
  const upper = document.createNode("upper");
  const lower = document.createNode("lower").setTranslation([0, 0.5, 0]);
  upper.addChild(lower);
  const skin = document.createSkin("limb").addJoint(upper).addJoint(lower).setSkeleton(upper)
    .setInverseBindMatrices(accessor(Accessor.Type.MAT4, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -0.5, 0, 1]));
  const node = document.createNode("limb").setMesh(document.createMesh("limb").addPrimitive(primitive)).setSkin(skin);
  document.createScene("limb").addChild(upper).addChild(node);
  const half = Math.SQRT1_2;
  const sampler = document.createAnimationSampler()
    .setInput(accessor(Accessor.Type.SCALAR, [0, 1]))
    .setOutput(accessor(Accessor.Type.VEC4, [0, 0, 0, 1, 0, 0, half, half]));
  document.createAnimation("bend").addSampler(sampler)
    .addChannel(document.createAnimationChannel().setTargetNode(lower).setTargetPath("rotation").setSampler(sampler));
  return { document, node, primitive };
}

function inputFor({ document, node, primitive }: ReturnType<typeof limb>, posed: Float32Array[]) {
  const rest = skinnedPositions(node, primitive, worldMatrices(document));
  const streams = [...posed, readFloats(primitive.getAttribute("NORMAL")!)];
  const count = rest.length / 3, stride = streams.length * 3;
  const attributes = new Float32Array(count * stride);
  for (let v = 0; v < count; v += 1) streams.forEach((stream, s) => attributes.set(stream.subarray(v * 3, v * 3 + 3), v * stride + s * 3));
  return { positions: rest, attributes, weights: new Array(stride).fill(1), lock: null, lockBorder: true, prune: false };
}

test("the weld merges only identical vertices and every corner reads the same values afterwards", async () => {
  const { document, primitive } = limb({ split: true });
  const before = primitive.getAttribute("POSITION")!.getCount();
  const reports = await weldLossless(document);
  const report = reports.get(primitive)!;
  assert.equal(report.verticesBefore, before);
  assert.equal(report.verticesAfter, 16 * 25);
  assert.equal(report.triangles, 16 * 24 * 2);
  assert.equal(primitive.listTargets()[0]!.getAttribute("POSITION")!.getCount(), report.verticesAfter);
});

test("rest-pose skinning reproduces the bind positions and a sampled pose bends only the lower joint's part", () => {
  const { document, node, primitive } = limb();
  const bind = readFloats(primitive.getAttribute("POSITION")!);
  const rest = skinnedPositions(node, primitive, worldMatrices(document));
  rest.forEach((value, i) => assert.ok(Math.abs(value - bind[i]!) < 1e-6));
  const bent = skinnedPositions(node, primitive, worldMatrices(document, sampleClip(document.getRoot().listAnimations()[0]!, 1)));
  const tip = bind.length - 3;
  assert.ok(Math.abs(bent[1]! - bind[1]!) < 1e-6, "the root ring stays");
  assert.ok(bent[tip]! < -0.4, "the tip swings a quarter turn about Z");
  const heavy = skinnedPositions(node, primitive, worldMatrices(document), { weights: [1] });
  assert.ok(Math.abs(heavy[0]! - 0.12) < 1e-6, "a morph weight moves the vertex by its delta before skinning");
});

test("levels are index-only: they reference LOD0's vertices and never touch them", () => {
  const fixture = limb({ sides: 24, segments: 48 });
  const { primitive } = fixture;
  const input = inputFor(fixture, []);
  const positions = primitive.getAttribute("POSITION")!.getArray()!.slice();
  const lod0 = Uint32Array.from(primitive.getIndices()!.getArray()!);
  const lod1 = simplifyIndexOnly(lod0, input, lod0.length / 6, 1);
  const lod2 = simplifyIndexOnly(lod1.indices, input, lod0.length / 15, 1);
  assert.ok(lod1.triangles <= lod0.length / 6 && lod2.triangles <= lod1.triangles && lod2.triangles > 0);
  const count = primitive.getAttribute("POSITION")!.getCount();
  assert.ok([...lod1.indices, ...lod2.indices].every((index) => index < count));
  assert.deepEqual(primitive.getAttribute("POSITION")!.getArray(), positions);
});

test("the error cap stops a level early, and sampled poses make the bend cost error", () => {
  const fixture = limb({ sides: 24, segments: 48 });
  const { document, node, primitive } = fixture;
  const lod0 = Uint32Array.from(primitive.getIndices()!.getArray()!);
  const capped = simplifyIndexOnly(lod0, inputFor(fixture, []), 8, 1e-5);
  assert.equal(capped.limitedBy, "error");
  assert.ok(capped.triangles > 8);
  const bent = skinnedPositions(node, primitive, worldMatrices(document, sampleClip(document.getRoot().listAnimations()[0]!, 1)));
  const rest = skinnedPositions(node, primitive, worldMatrices(document));
  const withoutPose = simplifyIndexOnly(lod0, inputFor(fixture, [rest]), 8, 0.004);
  const withPose = simplifyIndexOnly(lod0, inputFor(fixture, [bent]), 8, 0.004);
  assert.ok(withPose.triangles > withoutPose.triangles, `${withPose.triangles} triangles with the bent pose, ${withoutPose.triangles} without`);
});
