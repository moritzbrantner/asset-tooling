// Continuous facial controls and complexion (#854): the control, iris and overlay tables against the Blender recipes,
// and the descriptor sections the generic bodies ship.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  FACE_CONTROLS, FACE_CONTROL_TARGETS, FACE_CONTROLS_ELSEWHERE, FACE_IRISES, FACE_OVERLAYS, FACE_OVERLAY_NEUTRAL, FACE_PRESETS, FEMALE_FACE_PRESETS,
  faceComplexionAppearance, faceControlsAppearance, overlayAgesAppearance,
} from "../src/face-controls.js";
import { FACE_MORPH_TARGETS } from "../src/face-variants.js";
import { PHYSIQUE_TARGETS, VARIETY_AGES, VARIETY_MORPH_TARGETS, VARIETY_SKIN_MATERIALS, VARIETY_SKIN_TONES } from "../src/male-variety.js";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const recipe = (name: string) => readFile(path.join(ROOT, "adapters/blender", name), "utf8");

test("the control table matches face_controls.py, in target order, with unique names", async () => {
  const script = await recipe("face_controls.py");
  const block = script.slice(script.indexOf("CONTROLS = {"), script.indexOf("}\nKEYS"));
  const declared = [...block.matchAll(/"(\w+)": \("([\w.]+)", "([\w.]+)"\)/g)].map(([, id, lower, upper]) => ({ id, lower, upper }));
  assert.deepEqual(declared, FACE_CONTROLS.map(({ id, lower, upper }) => ({ id, lower, upper })));
  assert.equal(FACE_CONTROL_TARGETS.length, FACE_CONTROLS.length * 2);
  const all = [...FACE_MORPH_TARGETS, ...FACE_CONTROL_TARGETS, ...VARIETY_MORPH_TARGETS];
  assert.equal(new Set(all).size, all.length, "control targets clash with the face, age, build or physique targets");
  for (const control of FACE_CONTROLS) assert.ok(script.includes(`"${control.id}": `) && new RegExp(`"${control.id}": [\\d.]+`).test(script), `${control.id} has a gain`);
});

test("the descriptor's face controls follow the physique contract and name existing targets", () => {
  const { controls, controlOrder, presets } = faceControlsAppearance();
  assert.equal(controlOrder.length, FACE_CONTROLS.length + FACE_CONTROLS_ELSEWHERE.length);
  assert.ok(FACE_CONTROLS.length >= 20 && FACE_CONTROLS.length <= 30);
  const known = new Set([...FACE_MORPH_TARGETS, ...FACE_CONTROL_TARGETS, ...Object.values(PHYSIQUE_TARGETS).flat()]);
  for (const id of controlOrder) {
    const control = controls[id]!;
    assert.deepEqual([control.min, control.max, control.default], [0, 1, 0.5], id);
    assert.ok(known.has(control.lower) && known.has(control.upper), id);
  }
  assert.equal(controls.jawProjection.source, "physique.controls");
  assert.equal(controls.jawWidth.source, "face.features");
  for (const preset of presets) {
    for (const [id, value] of Object.entries(preset.controls)) assert.ok(id in controls && value >= 0 && value <= 1, `${preset.id}: ${id}`);
  }
  assert.deepEqual(FACE_PRESETS[0].controls, {}, "the base preset is the neutral face");
});

test("the woman's presets, gains and ages (#855) reuse the shared controls and overlays", async () => {
  const { controls, presets } = faceControlsAppearance("female");
  assert.deepEqual(presets.map(({ id }) => id), FEMALE_FACE_PRESETS.map(({ id }) => id));
  assert.notDeepEqual(presets.map(({ id }) => id), FACE_PRESETS.map(({ id }) => id));
  for (const preset of presets) {
    for (const [id, value] of Object.entries(preset.controls)) assert.ok(id in controls && value >= 0 && value <= 1, `${preset.id}: ${id}`);
  }
  const script = await recipe("face_controls.py");
  const female = script.slice(script.indexOf('"female": {'), script.indexOf("}", script.indexOf('"female": {')));
  for (const [, id] of female.matchAll(/"(\w+)": [\d.]+/g)) assert.ok(FACE_CONTROLS.some((control) => control.id === id), id);
  const ages = overlayAgesAppearance({ ages: VARIETY_AGES, variants: ["default"], head: "Superhero_Female", eyebrows: "Eyebrows" });
  assert.deepEqual(ages.options.map(({ id }) => id), VARIETY_AGES.map(({ id }) => id));
  const overlays = new Set(FACE_OVERLAYS.map(({ id }) => id));
  for (const option of ages.options) for (const overlay of Object.keys(option.overlays)) assert.ok(overlays.has(overlay), overlay);
  assert.equal(ages.options.find(({ id }) => id === "age.old")!.overlays["overlay.wrinkles"], 1);
});

test("the iris and overlay tables match face_complexion.py, and the complexion section", async () => {
  const script = await recipe("face_complexion.py");
  for (const { id } of FACE_IRISES) assert.ok(script.includes(`"${id.slice("iris.".length)}": `), id);
  const overlays = script.match(/OVERLAYS = \(([^)]*)\)/)![1]!;
  assert.deepEqual([...overlays.matchAll(/"([\w.]+)"/g)].map(([, name]) => `overlay.${name}`), FACE_OVERLAYS.map(({ id }) => id));
  assert.ok(script.includes(`NEUTRAL = ${String(FACE_OVERLAY_NEUTRAL).replace(/^0\./, ".")}`));
  const section = faceComplexionAppearance({ eyeMaterial: "MI_Eyes", headMaterial: "MI_Superhero_Male",
    skinTones: { skin: "skin.light", materials: VARIETY_SKIN_MATERIALS, tones: VARIETY_SKIN_TONES } });
  assert.equal(section.entry, "skin.complexion");
  assert.deepEqual(section.skinTone!.stops, VARIETY_SKIN_TONES.map(({ id }) => id));
  assert.equal(section.skinTone!.default, 0.2, "tone.light is the second of six stops");
  assert.equal(section.irises.default, "iris.brown");
  assert.equal(section.overlays.options.length, FACE_OVERLAYS.length);
  assert.ok(!("skinTone" in faceComplexionAppearance({ eyeMaterial: "MI_Eyes", headMaterial: "MI_Superhero_Female" })));
});
