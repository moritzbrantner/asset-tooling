import { test, expect } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildOutpostFloor, FLOOR_KEY, FLOOR_TAR } from "../scripts/build-outpost-floor.ts";

test("floor replay rejects a different recipe before Blender is run", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "outpost-floor-replay-"));
  try {
    expect(FLOOR_KEY).toBe("outpost-floor.kit.tile");
    expect(FLOOR_TAR).toBe("outpost-floor.kit.tar");
    await expect(buildOutpostFloor({ outDir, replay: { schema: "wrong" } })).rejects.toThrow("does not match");
  } finally { await rm(outDir, { recursive: true, force: true }); }
});
