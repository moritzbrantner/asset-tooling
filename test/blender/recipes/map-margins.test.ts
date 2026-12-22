// lod_bake.py's map margins against the function they replaced (#1252): map_margins.py holds that function as the oracle
// and compares every byte, over masks of every shape and over the maps of two real bakes, in Blender's own Python. The
// old function with its neighbours summed in another order, without the wrap at the borders, or stopped a round early
// must each be told apart. Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm } from "node:fs/promises";

const ROOT = path.resolve(import.meta.dirname, "../../..");
type Report = {
  numpy: string; blender: string | null; compared: number; failed: string[];
  bakes: Array<{ name: string; known: number; rings: number }>; caught: Record<string, string[]>;
};

test("map margins keep the old function's bytes, and a wrong order, border or number of rounds is caught", {
  skip: !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set", timeout: 900_000,
}, async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "map-margins-"));
  try {
    const result = path.join(directory, "result.json");
    await promisify(execFile)(process.env.ASSET_TOOLING_BLENDER!, ["--background", "--factory-startup", "--python-exit-code", "1", "--python",
      path.join(import.meta.dirname, "map_margins.py"), "--", path.join(ROOT, "adapters/blender/lod_bake.py"), result], { maxBuffer: 1 << 26 });
    const report = JSON.parse(await readFile(result, "utf8")) as Report;
    t.diagnostic(`numpy ${report.numpy}, Blender ${report.blender}: ${report.compared} images; ${Object.entries(report.caught).map(([control, cases]) => `${control} caught by ${cases.length}`).join(", ")}`);
    assert.deepEqual(report.failed, []);
    assert.equal(report.compared, MASK_IMAGES + report.bakes.length);
    // Colour, ORM and occlusion where rays missed, then the margins of the three maps, at both sizes.
    assert.equal(report.bakes.length, 12);
    assert.ok(report.bakes.every(({ known, rings }) => known > 0 && known < 1 && rings > 1), JSON.stringify(report.bakes));
    for (const [control, cases] of Object.entries(report.caught)) {
      assert.ok(cases.some((name) => !name.startsWith("bake")), `${control} is caught by a mask`);
      assert.ok(cases.some((name) => name.startsWith("bake")), `${control} is caught by a real bake`);
    }
    for (const side of ["top", "bottom", "left", "right"]) {
      assert.ok(report.caught["no wrapping"]!.some((name) => name.startsWith(`touches the ${side}`)), `the ${side} border wraps`);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

/** Images map_margins.py makes from its masks. */
const MASK_IMAGES = 362;
