import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";

const blender = process.env.ASSET_TOOLING_BLENDER;

test("seasonal branch frames match Blender and preserve bark coordinates through a right angle", {
  skip: !blender && "ASSET_TOOLING_BLENDER is not set",
}, () => {
  const recipe = join(import.meta.dir, "tree-wood-frames.py");
  const run = spawnSync(blender!, ["-b", "--factory-startup", "--python-exit-code", "1", "-P", recipe], { encoding: "utf8" });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr + run.stdout);
});
