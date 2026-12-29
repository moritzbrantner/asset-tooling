// #1513: adapters/blender/convex_pieces.py cuts a model into convex solids with CoACD (src/coacd.ts), checked on plain
// shapes before the rock and deadwood kits rely on it. Skips without a Blender or the wheel (`bun scripts/install-coacd.ts`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Vector3 } from "three";
import { convexPieces, surfaces, type ConvexCut } from "../../../scripts/convex-pieces.ts";
import type { CollisionPieces } from "../../../scripts/tree-collision.ts";
import { COACD_DEFAULT_PATH } from "../../../src/coacd.ts";
import { assertConvexPieces, convexFit } from "../../convex-pieces-checks.ts";
import { box, model, open, pipe, type Faces } from "../../convex-pieces-shapes.ts";
import { depth, solids } from "../../tree-collision-checks.ts";

const wheel = process.env.ASSET_TOOLING_COACD_WHEEL ?? COACD_DEFAULT_PATH;
const skip = !process.env.ASSET_TOOLING_BLENDER ? "set ASSET_TOOLING_BLENDER" : !existsSync(wheel) ? "run bun scripts/install-coacd.ts" : false;
const holds = (pieces: CollisionPieces, x: number, y: number, z: number) => solids(pieces).some((solid) => depth(new Vector3(x, y, z), solid) > 0);

test("a model becomes solids on its surface, and the same ones again", { skip, timeout: 300_000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "convex-pieces-"));
  let runs = 0;
  const cut = (parts: Faces[], how: ConvexCut, core?: Faces) => convexPieces(root, {
    workspace: path.join(root, `run-${runs++}`), key: "test", document: model(...parts), cut: how, cores: core ? surfaces(model(core)) : [],
  });
  try {
    // A rock with a step: its foot is open, a stone stands beside it and a twig as thick as a finger sticks out of the air.
    const step: Faces[] = [open([0, 0.5, 0], [4, 1.4, 2]), box([3, 0.2, 0], [0.6, 0.8, 0.6]), box([-3, 0.6, 0], [1, 0.05, 0.05])];
    const rock = await cut(step, { threshold: 0.1, thin: 0.1 });
    assertConvexPieces("rock", rock, convexFit(model(step[0]!, step[1]!), rock), 2);
    assert.equal(rock.pieces.length, 2);
    assert.ok(holds(rock, 0, 0.5, 0) && holds(rock, 3, 0.2, 0) && !holds(rock, -3, 0.6, 0));
    assert.deepEqual(await cut(step, { threshold: 0.1, thin: 0.1 }), rock);

    // A hollow log is cut round its hollow; the core that runs through it fills that.
    const log = pipe(3, 0.3, 0.45, 0.45);
    const hollow = await cut([log], { threshold: 0.1 }), solid = await cut([log], { threshold: 0.1 }, pipe(2.9, 0, 0.4, 0.45).filter((face) => new Set(face.map(String)).size === 3));
    assert.ok(!holds(hollow, 0.1, 0.45, 0.01), "the hollow stays without a core");
    assert.ok(solid.pieces.length < hollow.pieces.length);
    for (let x = -1.3; x < 1.4; x += 0.2) assert.ok(holds(solid, x, 0.45, 0.01), `the log is solid at ${x}`);
    const { proud } = convexFit(model(log), solid, { cores: surfaces(model(pipe(2.9, 0, 0.4, 0.45).filter((face) => new Set(face.map(String)).size === 3))) });
    assert.ok(proud.most < 0.05, `the solid log stands ${proud.most} m out of the drawn one`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
