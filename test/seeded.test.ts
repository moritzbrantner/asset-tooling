// The seed function's TypeScript port (Decision 5.1.i1121, asset-tooling#1121). Blender's own outputs are compared
// with it in test/blender/recipes/geometry-nodes.test.ts; here it is checked against Hash Value outputs read from
// Blender 5.3.1 and against the Python port.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hashValue, seeded, seededUnit, SEEDED_RANGE } from "../src/seeded.ts";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

test("hashValue is Blender's Hash Value node on integers", () => {
  // [value, seed, hash] as Blender 5.3.1's Hash Value (INT) node returned them (as unsigned 32-bit numbers).
  const blender: Array<[number, number, number]> = [
    [0, 0, 2755625498], [1, 0, 2672271402], [0, 1, 1083802906], [5, 7, 3498798112], [123456, 5404, 4105047354], [-3, 9, 1401709152],
  ];
  for (const [value, seed, expected] of blender) assert.equal(hashValue(value, seed), expected, `hash(${value}, ${seed})`);
});

test("seeded numbers are exact float32 values in [min, max)", () => {
  for (let index = 0; index < 2000; index += 1) {
    const unit = seededUnit(5404, 3, index);
    assert.ok(unit >= 0 && unit < 1);
    assert.equal(unit * SEEDED_RANGE, Math.floor(unit * SEEDED_RANGE), "24 bits, no rounding");
    assert.equal(Math.fround(unit), unit);
    const value = seeded(5404, 3, index, -0.12, 0.42);
    assert.ok(value >= Math.fround(-0.12) && value <= Math.fround(0.42));
    assert.equal(Math.fround(value), value);
  }
  assert.equal(seededUnit(1, 2, 3), seededUnit(1, 2, 3), "a seed, slot and index always give the same number");
  assert.notEqual(seededUnit(1, 2, 3), seededUnit(1, 3, 3), "another slot gives another number");
  assert.notEqual(seededUnit(1, 2, 3), seededUnit(2, 2, 3), "and so does another seed");
  assert.throws(() => seededUnit(1.5, 0, 0), /32-bit integer/);
});

test("the Python port gives the same numbers", () => {
  const cases = [[0, 0, 0], [5404, 3, 17], [-1, 7, 2147483647], [2147483647, -2147483648, 99], [123, 4, -5]];
  const script = [
    "import json, runpy, sys",
    `m = runpy.run_path(${JSON.stringify(path.join(ROOT, "adapters/blender/seeded.py"))})`,
    "cases = json.loads(sys.argv[1])",
    "print(json.dumps([[m['seeded_unit'](*c), m['seeded'](*c, -0.12, 0.42), m['hash_value'](c[2], c[0])] for c in cases]))",
  ].join("\n");
  const result = Bun.spawnSync(["python3", "-I", "-c", script, JSON.stringify(cases)], { stdout: "pipe", stderr: "pipe" });
  assert.equal(result.exitCode, 0, result.stderr.toString());
  const python = JSON.parse(result.stdout.toString()) as Array<[number, number, number]>;
  cases.forEach(([seed, slot, index], at) => {
    assert.deepEqual(python[at], [seededUnit(seed!, slot!, index!), seeded(seed!, slot!, index!, -0.12, 0.42), hashValue(index!, seed!)], `case ${at}`);
  });
});
