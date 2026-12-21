import test from "node:test";
import assert from "node:assert/strict";
import { Document } from "@gltf-transform/core";
import {
  GRASS_MOTION, applyVegetationMotion, validateVegetationMotionRecipe, vegetationMotionBounds, vegetationMotionFields,
  vegetationMotionMargin, vegetationPhase,
} from "../src/vegetation-motion.ts";

// An independently authored fixture: a grass clump of three 0.6 m blades (one quad each, cut-out) and an opaque stem.
function fixture(order: "grass-first" | "stem-first" = "grass-first") {
  const document = new Document();
  const buffer = document.createBuffer();
  const leaf = document.createMaterial("leaf").setAlphaMode("MASK");
  const bark = document.createMaterial("bark");
  const quad = (x: number, top: number) => [x, 0, 0, x + 0.05, 0, 0, x + 0.05, top, 0, x, top, 0];
  const grass = () => {
    const positions = [...quad(0, 0.6), ...quad(0.2, 0.3), ...quad(0.4, 0.6)];
    const indices = [0, 1, 2].flatMap((b) => [0, 1, 2, 0, 2, 3].map((i) => 4 * b + i));
    const primitive = document.createPrimitive().setMaterial(leaf)
      .setAttribute("POSITION", document.createAccessor().setType("VEC3").setArray(new Float32Array(positions)).setBuffer(buffer))
      .setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint16Array(indices)).setBuffer(buffer));
    return document.createMesh("grass").addPrimitive(primitive);
  };
  const stem = () => {
    const primitive = document.createPrimitive().setMaterial(bark)
      .setAttribute("POSITION", document.createAccessor().setType("VEC3").setArray(new Float32Array(quad(1, 1.2))).setBuffer(buffer))
      .setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint16Array([0, 1, 2, 0, 2, 3])).setBuffer(buffer));
    return document.createMesh("stem").addPrimitive(primitive);
  };
  if (order === "grass-first") { grass(); stem(); } else { stem(); grass(); }
  return document;
}

const mesh = (document: Document, name: string) => document.getRoot().listMeshes().find((m) => m.getName() === name)!;
const wind = (document: Document, name: string) => [...mesh(document, name).listPrimitives()[0]!.getAttribute("_WIND")!.getArray()!];
const positions = (document: Document) => document.getRoot().listMeshes().map((m) => [...m.listPrimitives()[0]!.getAttribute("POSITION")!.getArray()!]);

test("the height profile writes _WIND as normalized bytes: bend from each plant's foot, flutter on cut-outs only", () => {
  const document = fixture();
  const before = positions(document);
  const result = applyVegetationMotion(document, GRASS_MOTION);
  assert.deepEqual(result.plants, { grass: 3, stem: 1 });
  const accessor = mesh(document, "grass").listPrimitives()[0]!.getAttribute("_WIND")!;
  assert.equal(accessor.getComponentType(), 5121);
  assert.ok(accessor.getNormalized());
  const grass = wind(document, "grass");
  // Blade 0 (0.6 m): foot 0, tip (0.6 / 0.6)^2 = 1. Blade 1 (0.3 m): tip (0.5)^2 = 0.25 -> 64.
  assert.deepEqual([0, 1, 2, 3].map((v) => grass[4 * v]), [0, 0, 255, 255]);
  assert.deepEqual([4, 5, 6, 7].map((v) => grass[4 * v]), [0, 0, 64, 64]);
  assert.ok([...Array(12).keys()].every((v) => grass[4 * v + 1] === 255 && grass[4 * v + 3] === 0));
  const stem = wind(document, "stem");
  // The stem is 1.2 m: it reaches full weight at the declared height (0.6 m) and stays there; opaque, so no flutter.
  assert.deepEqual([0, 1, 2, 3].map((v) => [stem[4 * v], stem[4 * v + 1]]), [[0, 0], [0, 0], [255, 0], [255, 0]]);
  // Geometry is never touched: zero motion is the source's rest pose.
  assert.deepEqual(positions(document), before);
});

test("plants get related but non-lockstep phases, one per plant, within the declared variation", () => {
  const document = fixture();
  applyVegetationMotion(document, GRASS_MOTION);
  const grass = wind(document, "grass");
  const phases = [0, 1, 2].map((b) => grass[4 * (4 * b) + 2]!);
  for (let b = 0; b < 3; b += 1) for (let c = 0; c < 4; c += 1) assert.equal(grass[4 * (4 * b + c) + 2], phases[b]);
  assert.equal(new Set(phases).size, 3);
  assert.ok(phases.every((p) => p < 255 * GRASS_MOTION.phaseVariation + 1));
  const lockstep = fixture();
  applyVegetationMotion(lockstep, { ...GRASS_MOTION, phaseVariation: 0 });
  assert.ok(wind(lockstep, "grass").every((v, i) => i % 4 !== 2 || v === 0));
});

test("phases depend on seed and identity only, not on load order or repeated application", () => {
  const a = fixture("grass-first");
  const b = fixture("stem-first");
  applyVegetationMotion(a, GRASS_MOTION);
  applyVegetationMotion(b, GRASS_MOTION);
  applyVegetationMotion(b, GRASS_MOTION);
  assert.deepEqual(wind(a, "grass"), wind(b, "grass"));
  assert.deepEqual(wind(a, "stem"), wind(b, "stem"));
  assert.equal(vegetationPhase(145, "instance-7", 1), vegetationPhase(145, "instance-7", 1));
  assert.notEqual(vegetationPhase(145, "instance-7", 1), vegetationPhase(146, "instance-7", 1));
  assert.notEqual(vegetationPhase(145, "instance-7", 1), vegetationPhase(145, "instance-8", 1));
  assert.equal(vegetationPhase(145, "instance-7", 0), 0);
  assert.throws(() => vegetationPhase(145, "", 1), /identity/);
  const reseeded = fixture();
  applyVegetationMotion(reseeded, { ...GRASS_MOTION, seed: 9 });
  assert.notDeepEqual(wind(reseeded, "grass"), wind(a, "grass"));
});

test("zero amplitude is the static variant: no motion in the preset, the rest pose in the geometry", () => {
  const document = fixture();
  const before = positions(document);
  const { motion } = applyVegetationMotion(document, { ...GRASS_MOTION, amplitude: 0 });
  assert.deepEqual(motion.foliageWind, { sway: 0, height: 0.6, branch: 0, flutter: 0, weights: "attribute" });
  assert.equal(motion.static, true);
  assert.equal(motion.bounds.margin, 0);
  assert.deepEqual(positions(document), before);
});

test("the preset records owner, units, phase policy, the unsupported baked loop and conservative bounds", () => {
  const motion = vegetationMotionFields(GRASS_MOTION);
  assert.equal(motion.owner, "render-engine/foliage-wind");
  assert.deepEqual(motion.foliageWind, { sway: 0.12, height: 0.6, branch: 0.02, flutter: 0.012, weights: "attribute" });
  assert.equal(motion.static, false);
  assert.equal(motion.loop.periodic, false);
  assert.equal(motion.loop.baked.supported, false);
  // 1 * (1 + 0.6) * (0.12 + sqrt(1.25) * 0.02 + 0.012)
  assert.ok(Math.abs(motion.bounds.margin - 1.6 * (0.132 + Math.sqrt(1.25) * 0.02)) < 1e-12);
  assert.equal(vegetationMotionMargin({ sway: 1, branch: 0, flutter: 0 }, { maxStrength: 2, maxGustStrength: 0 }), 2);
  assert.deepEqual(vegetationMotionBounds([0, 0, 0], [1, 2, 1], 0.5), { min: [-0.5, -0.5, -0.5], max: [1.5, 2.5, 1.5] });
});

test("authored weights are checked and kept; a source without them fails closed", () => {
  const document = fixture();
  applyVegetationMotion(document, GRASS_MOTION);
  const authored = wind(document, "grass");
  const recipe = { ...GRASS_MOTION, weights: "authored" as const, profile: undefined, seed: 1 };
  delete (recipe as { profile?: unknown }).profile;
  const { motion } = applyVegetationMotion(document, recipe);
  assert.deepEqual(wind(document, "grass"), authored);
  assert.match(motion.attribute.rule, /authored/);
  assert.throws(() => applyVegetationMotion(fixture(), recipe), /no _WIND/);
  assert.throws(() => validateVegetationMotionRecipe({ ...recipe, profile: GRASS_MOTION.profile }), /profile applies only/);
});

test("invalid, nonfinite and unsupported input is rejected before anything is written", () => {
  for (const [patch, message] of [
    [{ schemaVersion: 2 }, /schemaVersion/],
    [{ sway: Number.NaN }, /finite/],
    [{ flutter: Infinity }, /finite/],
    [{ height: 0 }, /height must be within/],
    [{ amplitude: 1.5 }, /amplitude/],
    [{ seed: -1 }, /seed/],
    [{ seed: 1.5 }, /seed/],
    [{ period: 2 }, /unsupported field period/],
    [{ weights: "vertexColor" }, /weights/],
    [{ profile: { stiffness: 9, leafFlutter: 1 } }, /stiffness/],
    [{ bounds: { maxStrength: 1 } }, /maxGustStrength/],
  ] as const) assert.throws(() => validateVegetationMotionRecipe({ ...GRASS_MOTION, ...patch }), message);
  const { profile: _, ...noProfile } = GRASS_MOTION;
  assert.throws(() => validateVegetationMotionRecipe(noProfile), /profile must be an object/);

  // A nonfinite position in the second mesh: the first mesh gets no _WIND either.
  const broken = fixture();
  const stem = mesh(broken, "stem").listPrimitives()[0]!.getAttribute("POSITION")!;
  stem.setArray(new Float32Array([0, Number.NaN, 0, ...[...stem.getArray()!].slice(3)]));
  assert.throws(() => applyVegetationMotion(broken, GRASS_MOTION), /finite/);
  assert.equal(mesh(broken, "grass").listPrimitives()[0]!.getAttribute("_WIND"), null);

  const unnamed = fixture();
  mesh(unnamed, "stem").setName("grass");
  assert.throws(() => applyVegetationMotion(unnamed, GRASS_MOTION), /unique non-empty name/);
});
