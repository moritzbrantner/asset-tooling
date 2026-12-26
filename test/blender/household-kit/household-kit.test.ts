// The Household kit (docs/household-kit.md): one asset per piece, each piece of furniture the size its shape promises the
// game's rules, and two people whose clothes and movements share a skeleton. The build runs with BLENDER_TESTS=1 and
// ASSET_TOOLING_BLENDER only.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { buildHouseholdKit, createHouseholdSpec, HOUSEHOLD_DESCRIPTOR_ATTACHMENT, HOUSEHOLD_FIGURES, HOUSEHOLD_RELEASE, householdKey, householdTriangles } from "../../../scripts/build-household-kit.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

const WALLS = ["side", "side.low", "door", "door.front", "door.low", "window", "window.tall", "cap", "cap.low", "post", "post.low"].map((part) => `wall.${part}`);
const FLOORS = ["boards", "tiles", "carpet", "paving"].map((part) => `floor.${part}`);
const GARDEN = ["lawn", "tuft", "flower", "street", "hedge", "fence", "tree", "streetlamp"].map((part) => `garden.${part}`);
const PROPS = ["pot", "plate", "dirty", "book", "brush", "can", "groceries", "snack"].map((part) => `prop.${part}`);
const WEARS = ["skin", "face", "hair.short", "hair.bun", "hair.curls", "top.tee", "top.tee.skin", "top.shirt", "top.jumper", "legs.jeans", "legs.chinos", "feet.shoes", "clips"];
const MOVEMENTS = ["stand", "walk", "walk-carry", "carry", "reach", "chop", "stir", "rinse", "shower", "sit", "sit-eat", "sit-snack", "sit-read", "stand-eat", "stand-snack", "stand-read", "listen", "sleep", "paint", "water", "talk", "laugh", "quarrel"];

test("a household spec runs the recipe with its sources, a person's with the body", () => {
  const input = (file: string) => ({ path: file, sha256: "a".repeat(64) });
  const house = createHouseholdSpec({ inputs: { script: input("household_kit.py"), common: input("kit_common.py") }, blenderVersion: "5.2.2" });
  assert.deepEqual(Object.keys(house.inputs).sort(), ["common", "script"]);
  const woman = createHouseholdSpec({ figure: "woman", inputs: { script: input("household_people.py"), body: input("body.gltf") }, blenderVersion: "5.2.2" });
  assert.equal((woman.parameters as { arguments: { figure?: string } }).arguments.figure, "woman");
  assert.equal(HOUSEHOLD_RELEASE, "household-kit", "one rolling release, never numbered");
  assert.ok(householdTriangles("wall.side") < householdTriangles("sofa"), "the longest start of a name counts");
});

test("the recipes build a verified kit whose pieces fit the shapes the game plays with", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 1_800_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "household-kit-"));
  try {
    const built = await buildHouseholdKit({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    const shapes = JSON.parse(await readFile(path.join(import.meta.dirname, "../../../adapters/blender/household_shapes.json"), "utf8"));
    const furniture = Object.keys(shapes.objects);
    const wanted = [...WALLS, ...FLOORS, ...furniture, "door.leaf", "door.front.leaf", ...PROPS, ...GARDEN, ...HOUSEHOLD_FIGURES.flatMap((figure) => WEARS.map((piece) => `person.${figure}.${piece}`))];
    assert.deepEqual(manifest.assets.map((entry) => entry.key).sort(), wanted.map(householdKey).sort());

    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".png")).length, 0);
    assert.equal(resources.filter((name) => name.endsWith(".ktx2")).length, 2);
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[HOUSEHOLD_RELEASE]!), []);
    for (const name of ["glow", "screen", "picture"]) assert.ok([...cost.materials].includes(name), `the game looks for the material '${name}'`);

    const withDescriptor = manifest.assets.find((asset) => asset.attachments?.length)!;
    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, withDescriptor.key, "default", HOUSEHOLD_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    assert.deepEqual(descriptor.shapes, shapes);
    for (const asset of descriptor.assets) {
      assert.ok(asset.triangles <= householdTriangles(asset.piece), `${asset.piece}: ${asset.triangles} triangles`);
      const shape = shapes.objects[asset.piece];
      if (!shape || !["floor", "flat"].includes(shape.stands)) continue;
      // What is bumped into is what is seen: a piece stays inside its half-metre cells, but for a fringe or a leaf, and
      // carries no more than a small pot plant or a tap above its working height.
      for (const [k, cells] of [[0, shape.footprint[0]], [2, shape.footprint[1]]] as const) {
        assert.ok(asset.bounds.max[k] <= cells / 4 + 0.1 && asset.bounds.min[k] >= -cells / 4 - 0.1, `${asset.piece} keeps to its floor along ${"xyz"[k]}`);
      }
      assert.ok(asset.bounds.min[1] > -0.01 && asset.bounds.max[1] < shape.height + 0.35, `${asset.piece} is about as high as its shape says`);
    }

    assert.deepEqual(descriptor.people.movements.map((clip: { name: string }) => clip.name).sort(), [...MOVEMENTS].sort());
    for (const figure of HOUSEHOLD_FIGURES) {
      const joints = (piece: string) => built.documents[`person.${figure}.${piece}`]!.getRoot().listSkins()[0]!.listJoints().map((joint) => joint.getName());
      const clips = built.documents[`person.${figure}.clips`]!.getRoot().listAnimations();
      assert.deepEqual(clips.map((clip) => clip.getName()).sort(), [...MOVEMENTS].sort());
      for (const piece of WEARS) assert.deepEqual(joints(piece), joints("skin"), `${piece} of the ${figure} moves with the same skeleton`);
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
