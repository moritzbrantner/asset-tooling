// The animal animation kit's data and measures that need no Blender (docs/animal-animations.md).
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { gaitPhases, overSeam, rootAt } from "../src/animal-animations.js";
import { ANIMALS, animalRecipe, createAnimalSpec } from "../scripts/build-animal-animations.ts";

const gaits = JSON.parse(await readFile(new URL("../adapters/blender/animal-gaits.json", import.meta.url), "utf8"));

test("the gait tables describe the footfalls their names promise", () => {
  const phase = (gait: string, leg: string) => gaits.gaits[gait].footfall[leg] as number;
  // A lateral-sequence walk: every forefoot a quarter of a stride after the hind foot of its side.
  for (const side of ["L", "R"]) assert.equal((phase("Walk", `F${side}`) - phase("Walk", `H${side}`) + 1) % 1, 0.25);
  // The trot pairs diagonals, the pace sides, and the camel's amble lies between walk and pace.
  assert.equal(phase("Trot", "HL"), phase("Trot", "FR"));
  assert.ok(Math.abs(phase("Pace", "HL") - phase("Pace", "FL")) < 0.1 && phase("Amble", "FL") < phase("Walk", "FL"));
  // Transverse: the forefeet land in the order of the hind feet; rotary: the other way round.
  const rightFirst = (gait: string, pair: string) => phase(gait, `${pair}R`) < phase(gait, `${pair}L`);
  assert.equal(rightFirst("Gallop", "F"), rightFirst("Gallop", "H"));
  assert.notEqual(rightFirst("GallopRotary", "F"), rightFirst("GallopRotary", "H"));
  // Walking feet stand for more than half the stride, running feet for less.
  for (const [name, gait] of Object.entries<any>({ ...gaits.gaits, ...gaits.birds })) for (const duty of Object.values<number>(gait.duty)) assert.equal(duty > 0.5, gait.froude < 0.5, name);
});

test("neighbouring gaits are turned until their feet land together", () => {
  const names = ["Walk", "Trot", "Canter", "Gallop"], falls = names.map((name) => gaits.gaits[name].footfall as Record<string, number>), phases = gaitPhases(falls);
  assert.equal(phases[0], 0);
  for (let k = 1; k < names.length; k += 1) for (const foot of Object.keys(falls[k]!)) {
    const apart = Math.abs(((falls[k]![foot]! - phases[k]! - falls[k - 1]![foot]! + phases[k - 1]! + 1.5) % 1 + 1) % 1 - 0.5);
    assert.ok(apart < 0.3, `${names[k - 1]} to ${names[k]}: ${foot} lands ${apart.toFixed(2)} of a stride apart`);
  }
});

test("the root's way is read from a speed, a circle or rows", () => {
  assert.deepEqual(rootAt({ speed: 2 }, 1.5), { z: 3, x: 0, yaw: 0 });
  const half = rootAt({ speed: Math.PI, turnRate: 90 }, 2); // half a circle of 2 m radius to the left
  assert.ok(Math.abs(half.x - 4) < 1e-9 && Math.abs(half.z) < 1e-9 && Math.abs(half.yaw - Math.PI) < 1e-9);
  const rows = rootAt({ root: [[0, 0, 0, 0], [1, 2, 1, 90]] }, 0.5);
  assert.ok(rows.z === 1 && rows.x === 0.5 && Math.abs(rows.yaw - Math.PI / 4) < 1e-9);
});

test("a contact over a loop's seam is one span", () => {
  assert.deepEqual(overSeam([[0, 0.2], [0.7, 1]], 1), [[0.7, 1.2]]);
  assert.deepEqual(overSeam([[0.1, 0.6]], 1), [[0.1, 0.6]]);
});

test("every animal's run declares the kit's files and its source", async () => {
  const recipe = await animalRecipe();
  for (const entry of ANIMALS) {
    const spec = createAnimalSpec(entry, recipe, entry.sourceId ? { file: "source.glb", sha256: "a".repeat(64) } : null);
    assert.deepEqual(Object.keys(spec.inputs).sort(), ["bake", "behaviours", "birds", "bodies", "clips", "gaits", "rig", "script", "skins", ...(entry.sourceId ? ["source"] : []), "species"].sort());
  }
  assert.equal(new Set(ANIMALS.map(({ animal }) => animal)).size, ANIMALS.length);
});
