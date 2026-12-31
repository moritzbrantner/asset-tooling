import test from "node:test";
import assert from "node:assert/strict";
import { measureCrown } from "../scripts/tree-species.ts";

test("a crown's base, reach and shape come out as shares of the tree's height", () => {
  // A cone of leaves on a 10 m tree: from 2 m up, 3 m wide at its foot, and one stray leaf far below and outside.
  const leaves = Array.from({ length: 4000 }, (_, i) => { const up = (i % 100) / 100, turn = i * 2.4; return [3 * (1 - up) * Math.cos(turn), 2 + 8 * up, 3 * (1 - up) * Math.sin(turn)]; });
  const { base, radius, reach } = measureCrown(10, [...leaves, [9, .5, 0]].flat());
  assert.ok(Math.abs(base - .2) < .02 && Math.abs(radius - .3) < .02, `${base}, ${radius}`);
  assert.ok(reach.every((share, i) => i === 0 || share < reach[i - 1]!), "a cone narrows all the way up");
  assert.deepEqual(measureCrown(10, [0, 5, 0]).reach, [0, 0, 0, 0, 0], "one leaf on the trunk reaches nowhere");
});
