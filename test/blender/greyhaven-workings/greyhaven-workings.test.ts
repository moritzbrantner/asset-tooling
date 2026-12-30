// The workings of Greyhaven (docs/greyhaven-workings.md): what a game's simulation knows as a box, a ball or a volume is as large as
// that shape, what breaks has every piece it breaks into, and the kit keeps to its materials and its cost. The build skips unless
// ASSET_TOOLING_BLENDER names a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { WORKINGS_PLACED, WORKINGS_RELEASE, WORKINGS_TEXTURES, buildGreyhavenWorkings, workingsKey } from "../../../scripts/build-greyhaven-workings.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

/** The half extents a piece keeps to about its middle or, with `foot`, over its foot: mmorpg's piece table, hurt volumes and colliders. */
const BOXES: Record<string, { half: [number, number, number]; foot?: boolean; slack?: number }> = {
  crate: { half: [0.35, 0.35, 0.35] }, "heavy-crate": { half: [0.35, 0.35, 0.35] }, barrel: { half: [0.3, 0.45, 0.3] },
  "crate-lid": { half: [0.33, 0.03, 0.33] }, "crate-end": { half: [0.03, 0.29, 0.33] }, "crate-side": { half: [0.29, 0.29, 0.03] },
  "fence-post": { half: [0.06, 0.5, 0.066] }, "fence-rail": { half: [0.92, 0.05, 0.03] },
  boulder: { half: [0.7, 0.7, 0.7], slack: 0.06 }, "fall-rock-a": { half: [0.25, 0.25, 0.25], slack: 0.05 },
  "pressure-plate": { half: [0.7, 0.036, 0.7] },
  "mill-hoist": { half: [1, 4, 1], foot: true, slack: 0.03 }, "loading-dock": { half: [1.5, 0.75, 1.5], foot: true },
  "earth-pillar": { half: [0.9, 1.8, 0.9], foot: true, slack: 0.12 }, "headstone-a": { half: [0.34, 0.5, 1.4], foot: true, slack: 0.5 },
};
/** What each thing breaks into. */
const BREAKS: Record<string, string[]> = {
  crate: ["cracked", "lid", "end", "side"], "heavy-crate": ["cracked", "lid", "end", "side"], barrel: ["cracked", "stave", "lid"],
  "powder-barrel": ["cracked", "stave", "lid"], fence: ["cracked", "post", "rail"], "earth-pillar": ["cracked"], "ice-a": ["cracked"], "ice-d": ["cracked"],
};

test("the paints come from catalogued files", async () => {
  const storage = await readFile("catalog/storage.json", "utf8");
  for (const file of Object.values(WORKINGS_TEXTURES)) assert.ok(storage.includes(`assets/canonical/${file}`), file);
});

test("the recipe builds pieces as large as what they stand for, within the kit's cost", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 3_300_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "greyhaven-workings-"));
  try {
    const built = await buildGreyhavenWorkings({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual([...cost.materials].sort(), ["", ".ember", ".ice", ".large", ".wheat"].map((part) => `greyhaven-workings${part}`));
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[WORKINGS_RELEASE]!), []);

    type Asset = { key: string; bounds: { min: number[]; max: number[] }; lods: { levels: { variant: string; triangles: number }[] } };
    const assets = new Map((built.descriptor.assets as unknown as Asset[]).map((asset) => [asset.key, asset]));
    for (const [name, { half, foot = false, slack = 0.012 }] of Object.entries(BOXES)) {
      const { min, max } = assets.get(workingsKey(name))!.bounds;
      for (const axis of [0, 1, 2]) {
        const top = foot && axis === 1 ? half[1] * 2 : half[axis]!;
        assert.ok(Math.abs(max[axis]! - top) <= slack + (foot ? 0.05 : 0.045) && max[axis]! <= top + slack, `${name} reaches ${max[axis]} of ${top} on axis ${axis}`);
        if (!(foot && axis === 1)) assert.ok(min[axis]! >= -top - slack, `${name} leaves its box: ${min[axis]} on axis ${axis}`);
      }
    }
    // The blades hang where the pendulum's box swings: 2.2 to 3.4 m under the pivot, 1.4 m along the hinge.
    const blade = assets.get(workingsKey("swing-blade"))!.bounds;
    assert.ok(Math.abs(blade.min[1]! + 3.4) < 0.01 && Math.abs(blade.max[2]! - 0.2) < 0.01, "the blades fill the head");
    for (const [whole, parts] of Object.entries(BREAKS)) for (const part of parts) assert.ok(assets.has(workingsKey(`${whole}-${part}`)), `${whole} has its ${part}`);
    for (const name of ["board-a", "board-b", "seal-stone"]) {
      const { min, max } = assets.get(workingsKey(name))!.bounds;
      for (const axis of [0, 1, 2]) assert.ok(Math.abs(max[axis]! - 1) < 0.03 && Math.abs(min[axis]! + 1) < 0.03, `${name} fills the cube of one`);
    }
    // Every level is an entry, and is at most half the one before.
    for (const name of WORKINGS_PLACED) {
      const { key, lods: { levels } } = assets.get(workingsKey(name))!;
      for (const [index, { variant, triangles }] of levels.entries()) {
        assert.ok(manifest.assets.some((entry) => entry.key === key && entry.variant === variant), `${key} ${variant}`);
        if (index) assert.ok(triangles <= levels[index - 1]!.triangles / 2, `${key} ${variant}`);
      }
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
