import test from "node:test";
import assert from "node:assert/strict";
import { parityProblems, type ParityMetric } from "./oracle-parity.ts";

const height: ParityMetric = { name: "height", value: 0.05, limit: 0.02, bound: "max" }, overlap: ParityMetric = { name: "overlap", value: 0.95, limit: 0.9, bound: "min" };

test("a met limit is parity, a miss is named with its numbers", () => {
  assert.deepEqual(parityProblems([overlap, { ...height, value: 0.02 }]), []);
  assert.deepEqual(parityProblems([height]), ["height: 0.05, must be at most 0.02"]);
  assert.deepEqual(parityProblems([{ ...overlap, value: 0.5 }]), ["overlap: 0.5, must be at least 0.9"]);
});

test("a known gap covers a miss, and may only shrink", () => {
  assert.deepEqual(parityProblems([height], [{ name: "height", value: 0.06, issue: "#1" }]), []);
  assert.match(parityProblems([height], [{ name: "height", value: 0.04, issue: "#1" }])[0]!, /worse than its known gap of 0.04/);
  assert.match(parityProblems([{ ...height, value: 0.01 }], [{ name: "height", value: 0.06, issue: "#1" }])[0]!, /remove its known gap/);
});

test("nothing measured, a number that is none, and a gap without a measurement or an issue are no parity", () => {
  assert.deepEqual(parityProblems([]), ["nothing was measured"]);
  assert.match(parityProblems([{ ...height, value: Number.NaN }])[0]!, /not a measurement/);
  assert.deepEqual(parityProblems([overlap], [{ name: "colour", value: 1, issue: "later" }]).length, 2);
  assert.match(parityProblems([overlap, overlap])[0]!, /measured twice/);
});
