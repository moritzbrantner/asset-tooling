import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { configuredBlenderVersion, managedBlenderVersion, readBlenderRecipeSource } from "../src/blender-recipe-source.js";

// No Blender version is required (#993): recipes declare the version of the Blender they run with.
test("Blender version resolution honors the selected executable and falls back to the managed release", async () => {
  const previous = process.env.ASSET_TOOLING_BLENDER;
  const root = await mkdtemp(path.join(os.tmpdir(), "blender-version-test-"));
  try {
    assert.equal(await managedBlenderVersion(), "5.3.0");
    delete process.env.ASSET_TOOLING_BLENDER;
    assert.equal(await configuredBlenderVersion(), "5.3.0");
    // Not installed yet (mise names the managed path first): the managed release.
    process.env.ASSET_TOOLING_BLENDER = path.join(root, "missing", "blender");
    assert.equal(await configuredBlenderVersion(), "5.3.0");
    // The fakes below are shell scripts.
    if (process.platform === "win32") return;
    // A configured Blender declares its own version, whatever the managed release is.
    const fake = path.join(root, "blender");
    await writeFile(fake, "#!/bin/sh\necho 'Blender 9.8.7'\necho '\tbuild date: 2030-01-01'\n");
    await chmod(fake, 0o755);
    process.env.ASSET_TOOLING_BLENDER = fake;
    assert.equal(await configuredBlenderVersion(), "9.8.7");
    assert.equal((await readBlenderRecipeSource("lod.py")).blenderVersion, "9.8.7");
    const explicit = path.join(root, "explicit-blender");
    await writeFile(explicit, "#!/bin/sh\necho 'Blender 8.7.6'\n");
    await chmod(explicit, 0o755);
    assert.equal(await configuredBlenderVersion(explicit), "8.7.6");
    delete process.env.ASSET_TOOLING_BLENDER;
    assert.equal(await configuredBlenderVersion(explicit), "8.7.6");
    // Something that is not Blender fails closed.
    const other = path.join(root, "other");
    await writeFile(other, "#!/bin/sh\necho 'not blender'\n");
    await chmod(other, 0o755);
    process.env.ASSET_TOOLING_BLENDER = other;
    await assert.rejects(configuredBlenderVersion(), /cannot read the version/);
  } finally {
    if (previous === undefined) delete process.env.ASSET_TOOLING_BLENDER;
    else process.env.ASSET_TOOLING_BLENDER = previous;
    await rm(root, { recursive: true, force: true });
  }
});
