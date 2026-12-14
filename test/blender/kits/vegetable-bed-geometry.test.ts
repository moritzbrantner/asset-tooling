import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("vegetable bed has seeded, bounded crop geometry", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to run the crop geometry checks",
  timeout: 120_000,
}, () => {
  const script = fileURLToPath(new URL("./vegetable-bed-geometry.py", import.meta.url));
  const result = spawnSync(process.env.ASSET_TOOLING_BLENDER!, ["-b", "-t", "2", "--python-exit-code", "1", "--python", script], { encoding: "utf8" });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /vegetable geometry checks passed/);
});
