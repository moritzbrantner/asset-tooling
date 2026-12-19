import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const blender = process.env.ASSET_TOOLING_BLENDER;
test("Village rig has a connected input for every recipe and rejects invalid envelopes", {
  skip: process.env.BLENDER_TESTS !== "1",
}, () => {
  assert.ok(blender);
  execFileSync(blender, [
    "--background", "--factory-startup", "--python-exit-code", "1",
    "--python", resolve(import.meta.dir, "verify.py"), "--",
    "adapters/blender/village.py", "adapters/blender/village.json", "assets/authored/village-bay.blend",
  ], { cwd: resolve(import.meta.dir, "../../.."), stdio: "inherit", timeout: 60000 });
});

test("Combat layouts preserve routes, kit transforms and inspection guides in Blender", {
  timeout: 65_000,
  skip: process.env.BLENDER_TESTS !== "1",
}, () => {
  assert.ok(blender);
  execFileSync(blender, [
    "--background", "--factory-startup", "--python-exit-code", "1",
    "--python", resolve(import.meta.dir, "combat.py"),
  ], { cwd: resolve(import.meta.dir, "../../.."), stdio: "inherit", timeout: 60000 });
});

test("Industrial bays export both levels, clear paths, lift stops and belt connections", {
  timeout: 65_000,
  skip: process.env.BLENDER_TESTS !== "1",
}, () => {
  assert.ok(blender);
  execFileSync(blender, [
    "--background", "--factory-startup", "--python-exit-code", "1",
    "--python", resolve(import.meta.dir, "bays.py"),
  ], { cwd: resolve(import.meta.dir, "../../.."), stdio: "inherit", timeout: 60000 });
});

test("Hall assemblies preserve two detail levels, upper routes and hex-blended surfaces", {
  timeout: 125_000,
  skip: process.env.BLENDER_TESTS !== "1",
}, () => {
  assert.ok(blender);
  execFileSync(blender, [
    "--background", "--factory-startup", "--python-exit-code", "1",
    "--python", resolve(import.meta.dir, "halls.py"),
  ], { cwd: resolve(import.meta.dir, "../../.."), stdio: "inherit", timeout: 120000 });
});
