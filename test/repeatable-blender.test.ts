// The launcher the release builds run Blender through (scripts/repeatable-blender.ts, #1282), over a stand-in Blender
// that prints what it is started with. test/blender/recipes/repeatable-blender.test.ts runs the real one.
import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { ENVIRONMENT, THREADS, writeLauncher } from "../scripts/repeatable-blender.ts";

let directory = "";
beforeAll(async () => { directory = await mkdtemp(path.join(os.tmpdir(), "repeatable-blender-")); });
afterAll(async () => { await rm(directory, { recursive: true, force: true }); });

test.skipIf(process.platform === "win32")("starts Blender with the fixed settings and passes the arguments and the exit code on", async () => {
  const blender = path.join(directory, "it's a blender");
  await writeFile(blender, '#!/bin/sh\necho "$NPY_DISABLE_CPU_FEATURES|$OPENBLAS_CORETYPE"\nfor argument in "$@"; do printf "<%s>\\n" "$argument"; done\nexit 7\n');
  await chmod(blender, 0o755);
  const launcher = await writeLauncher(blender, path.join(directory, "bin", "blender"));
  const run = spawnSync(launcher, ["--background", "--", "two words", "$HOME"], { encoding: "utf8" });
  expect(run.status).toBe(7);
  expect(run.stdout.split("\n")[0]).toBe(`${ENVIRONMENT.NPY_DISABLE_CPU_FEATURES}|${ENVIRONMENT.OPENBLAS_CORETYPE}`);
  expect(run.stdout).toEndWith(`\n<--threads>\n<${THREADS}>\n<--background>\n<-->\n<two words>\n<$HOME>\n`);
});

test("refuses a Blender that is not there and a launcher over the Blender itself", async () => {
  await expect(writeLauncher(path.join(directory, "missing"), path.join(directory, "launcher"))).rejects.toThrow("ENOENT");
  await expect(writeLauncher(path.join(directory, "same"), path.join(directory, "same"))).rejects.toThrow("must not replace");
});
