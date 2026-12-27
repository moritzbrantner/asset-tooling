// The Shade workshop kit (docs/shade-workshop.md): one baked atlas split into one asset per piece, each thing the size of
// the boxes it collides with and of the hulls its shadow is projected from. The build skips unless ASSET_TOOLING_BLENDER
// names a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { buildShadeWorkshop, createShadeSpec, SHADE_DESCRIPTOR_ATTACHMENT, SHADE_MATERIAL, SHADE_RELEASE, SHADE_TRIANGLE_BUDGET, shadeKey } from "../../../scripts/build-shade-workshop.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

type Point = [number, number, number];

const CASTS = ["amphora", "arch", "crate", "drum", "frieze", "hand", "steps", "wing"];
/** What carries a cast that moves casts a shadow of its own. */
const CARRIERS = ["cart", "cradle", "table"];
/** A suit of armour: its stand, and the pieces it comes apart into. */
const ARMOUR = ["armour.breast", "armour.helm", "armour.legs", "armour.shield", "armour.stand"];
const THINGS = [...CASTS, ...CARRIERS, ...ARMOUR];
const LAMPS = ["lamp.lantern", "lamp.low", "lamp.stand"];
const FIGURE = ["arm", "chest", "forearm", "hat", "head", "hips", "scarf", "shin", "tail", "thigh"].map((part) => `figure.${part}`);
const REST = ["beam", "clockwork", "clockwork.key", "cradle.frame", "cradle.rope", "crank", "door.frame", "dress.mask", "dress.shelf", "dress.tools", "floor.board", "hoist.cord", "hoist.guide", "hoist.lamp", "hoist.pulley", "hoist.stop", "hoist.weight", "lamp.head", "lamp.pole", "lantern.housing", "ledge.bracket", "pendulum.lamp", "pendulum.pivot", "pendulum.rod", "rail.bar", "rail.hanger", "rail.stop", "table.base", "track.bar", "track.sleeper", "track.stop", "trolley.lamp", "turntable", "window.frame", "window.leaf", "window.pull"];

const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** How far a point is from the convex hull of `corners` at least: the best plane that a walk towards the hull finds between them. */
function outside(point: Point, corners: Point[]): number {
  let near = corners[0]!, best = 0;
  for (let step = 0; step < 400; step += 1) {
    const away = point.map((value, k) => value - near[k]!) as Point, length = Math.hypot(...away);
    if (length < 1e-4) return best;
    const far = corners.reduce((a, b) => (dot(b, away) > dot(a, away) ? b : a));
    best = Math.max(best, (dot(point, away) - dot(far, away)) / length);
    const edge = far.map((value, k) => value - near[k]!) as Point, along = dot(edge, edge);
    if (along < 1e-12) return best;
    const share = Math.min(1, Math.max(0, dot(away, edge) / along));
    near = near.map((value, k) => value + share * edge[k]!) as Point;
  }
  return best;
}

test("a shade workshop spec runs the recipe with its helper sources", () => {
  const sha = "a".repeat(64);
  const spec = createShadeSpec({ scriptSha256: sha, inputSha256: { common: sha, highlow: sha, lodbake: sha, castle: sha }, blenderVersion: "5.2.2" });
  assert.deepEqual(Object.keys(spec.inputs).sort(), ["castle", "common", "highlow", "lodbake", "script"]);
  assert.equal(SHADE_RELEASE, "shade-workshop", "one rolling release, never numbered");
});

test("a point's distance from a hull", () => {
  const cube = [0, 1].flatMap((x) => [0, 1].flatMap((y) => [0, 1].map((z) => [x, y, z] as Point)));
  assert.equal(outside([0.5, 0.5, 0.5], cube), 0);
  assert.ok(Math.abs(outside([0.5, 1.2, 0.5], cube) - 0.2) < 0.005);
});

test("the review shows every piece", async () => {
  const review = await readFile("adapters/blender/shade_workshop_review.py", "utf8");
  // A cord, a rope, a rod and a guide are bare sticks: the views of what moves in a room show them.
  for (const piece of [...THINGS, ...LAMPS, ...REST]) assert.match(review, new RegExp(`"${piece.replaceAll(".", "\\.")}["\\d.]`), piece);
});

test("the recipe builds a verified kit whose things are the bodies and the shadows they stand for", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 2_400_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "shade-workshop-"));
  try {
    const built = await buildShadeWorkshop({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    const parts = new Set(manifest.assets.map((entry) => entry.key.slice(shadeKey("").length).replace(/\.\d+$/, "")));
    assert.deepEqual([...parts].sort(), [...THINGS, ...LAMPS, ...FIGURE, ...REST].sort());

    // One material of three maps, stored once as KTX2, one draw a piece, inside the cost limit.
    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".png")).length, 0);
    assert.equal(resources.filter((name) => name.endsWith(".ktx2")).length, 3);
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual([...cost.materials], [SHADE_MATERIAL]);
    assert.equal(cost.maxima.drawCalls, 1);
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[SHADE_RELEASE]!), []);

    const first = manifest.assets.find((asset) => asset.key === shadeKey(built.descriptor.assets[0]!.role))!;
    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, first.key, "default", SHADE_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    assert.equal(descriptor.assets.length, manifest.assets.length);
    for (const asset of descriptor.assets) {
      assert.ok(asset.triangles <= SHADE_TRIANGLE_BUDGET[asset.group as keyof typeof SHADE_TRIANGLE_BUDGET], `${asset.key}: ${asset.triangles} triangles`);
      const boxes = asset.collisionProxies as { center: Point; size: Point }[] | undefined;
      assert.ok(boxes?.length || asset.collision === "none", `${asset.key} declares its collision`);
      assert.equal(Boolean(asset.light), LAMPS.includes(asset.role), `${asset.key}: only a lamp burns`);
      assert.equal(Boolean(asset.shadowHull?.length), THINGS.includes(asset.role), `${asset.key}: only a thing casts a shadow in the game`);
      if (!THINGS.includes(asset.role)) continue;

      // What is seen is what casts the shadow the player walks on: the mesh fills its hulls and stays inside them.
      const hulls = asset.shadowHull as Point[][], corners = hulls.flat();
      for (const k of [0, 1, 2]) {
        const lo = Math.min(...corners.map((corner) => corner[k]!)), hi = Math.max(...corners.map((corner) => corner[k]!));
        assert.ok(Math.abs(asset.bounds.min[k] - lo) < 0.03 && Math.abs(asset.bounds.max[k] - hi) < 0.03, `${asset.key} is as large as its shadow hull along ${"xyz"[k]}`);
      }
      const position = built.documents[asset.role]!.getRoot().listMeshes()[0]!.listPrimitives()[0]!.getAttribute("POSITION")!;
      let worst = 0;
      for (let index = 0; index < position.getCount(); index += 1) {
        const point = position.getElement(index, []) as Point;
        worst = Math.max(worst, Math.min(...hulls.map((hull) => outside(point, hull))));
      }
      assert.ok(worst < 0.04, `${asset.key} stands ${worst.toFixed(3)} m out of its shadow hull`);
    }

    // Every bake met its source nearly everywhere.
    for (const bake of descriptor.materials.workshop.bakes) {
      const texels = bake.size ** 2 * bake.coverage;
      assert.ok(bake.misses.normal < 0.02 * texels, `${bake.group}: ${bake.misses.normal} of ${Math.round(texels)} texels missed the source`);
      assert.ok(bake.source > 20 * bake.triangles, `${bake.group}: the source is many times the game mesh`);
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
