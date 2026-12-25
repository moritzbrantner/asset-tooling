// The launcher of the release builds over the real Blender (scripts/repeatable-blender.ts, #1282): its settings hold in a
// recipe that loads factory settings and makes a scene of its own.
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "bun:test";
import { THREADS, writeLauncher } from "../../../scripts/repeatable-blender.ts";

const blender = process.env.ASSET_TOOLING_BLENDER ?? "";

test.skipIf(process.env.BLENDER_TESTS !== "1" || !blender)("Blender runs with the settings that do not depend on the machine", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "repeatable-blender-"));
  try {
    const launcher = await writeLauncher(blender, path.join(directory, "blender"));
    const run = spawnSync(launcher, ["--background", "--factory-startup", "--python-exit-code", "1", "--python", path.join(import.meta.dirname, "repeatable-blender.py")], { encoding: "utf8" });
    expect(run.status, run.stderr).toBe(0);
    const line = run.stdout.split("\n").find((each) => each.startsWith("REPEATABLE "))!;
    expect(JSON.parse(line.slice("REPEATABLE ".length))).toEqual({ chosen: true, threads: THREADS, avx512: [], blas: "Haswell" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 120_000);
