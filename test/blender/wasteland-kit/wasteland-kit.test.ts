// Dustline's wasteland kit (docs/wasteland-kit.md): the recipe builds a verified gltf-resources-v1 bundle of every piece on one
// atlas, whose levels at least halve, whose survivors carry every clip on every joint and whose vehicles stand on their wheels.
// The build skips unless ASSET_TOOLING_BLENDER names a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { WASTELAND_DESCRIPTOR_ATTACHMENT, WASTELAND_MATERIAL, WASTELAND_BUILDINGS, WASTELAND_CLANS, WASTELAND_LEAST_SPARED, WASTELAND_PIECE_NAMES, WASTELAND_PIECES, WASTELAND_RELEASE, buildWastelandKit, createWastelandSpec, wastelandClips, wastelandKey } from "../../../scripts/build-wasteland-kit.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

test("a wasteland spec runs the packaged recipe for exactly one piece and level", () => {
  const input = (name: string) => ({ path: `${name}.py`, sha256: "a".repeat(64) });
  const spec = createWastelandSpec({ piece: "vehicle.truck", level: 1, inputs: { script: input("wasteland_kit") }, blenderVersion: "5.2.2" });
  assert.deepEqual(spec.parameters, { blenderVersion: "5.2.2", arguments: { schemaVersion: 1, piece: "vehicle.truck", level: 1 } });
  assert.equal(spec.assetId, "wasteland.vehicle.truck");
});

test("the recipe builds a verified kit on one atlas that moves and stands right", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 3_000_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "wasteland-kit-"));
  try {
    const built = await buildWastelandKit({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual([...new Set(manifest.assets.map((entry) => entry.key))].sort(), WASTELAND_PIECE_NAMES.map(wastelandKey).sort());

    // One opaque material on two pages, inside the cost limit.
    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".ktx2")).length, 2);
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual(cost.materials, [WASTELAND_MATERIAL]);
    assert.ok(cost.maxima.drawCalls <= 18, `${cost.maxima.drawCalls} moving parts in one piece`);
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[WASTELAND_RELEASE]!), []);
    for (const [piece, document] of Object.entries(built.documents)) {
      for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
        const colour = primitive.getAttribute("COLOR_0");
        assert.ok(colour, `${piece} carries its occlusion in COLOR_0`);
        const uv = primitive.getAttribute("TEXCOORD_0")!;
        // 32 bytes a corner: light in one byte, places on the atlas in two.
        assert.deepEqual([colour, uv].map((accessor) => [accessor!.getArray()!.constructor, accessor!.getNormalized()]), [[Uint8Array, true], [Uint16Array, true]], `${piece} is packed`);
        assert.ok(uv.getMinNormalized([]).every((value) => value >= 0) && uv.getMaxNormalized([]).every((value) => value <= 1), `${piece} stays on the atlas`);
      }
    }

    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, wastelandKey(WASTELAND_PIECE_NAMES[0]!), "default", WASTELAND_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    const byKey = Object.fromEntries(descriptor.assets.map((asset: any) => [asset.key, asset]));
    const near = (actual: number, wanted: number, within: number, what: string) => assert.ok(Math.abs(actual - wanted) <= within, `${what}: ${actual}, not ${wanted}`);
    for (const piece of WASTELAND_PIECE_NAMES) {
      const asset = byKey[wastelandKey(piece)];
      const levels = asset.lods.levels;
      for (let index = 1; index < levels.length; index += 1) assert.ok(levels[index].triangles * 2 <= levels[index - 1].triangles, `${piece}: ${levels[index].variant} at least halves`);
      for (let index = 1; index < levels.length; index += 1) assert.ok(levels[index - 1].triangles - levels[index].triangles >= WASTELAND_LEAST_SPARED, `${piece}: ${levels[index].variant} is worth an asset`);
      assert.equal(levels.at(-1).minScreenSize, 0);
      // What a match draws by the hundred gets down to its last ceiling.
      if (/^(person|vehicle|building)/.test(piece)) assert.ok(levels.at(-1).triangles <= WASTELAND_PIECES[piece]!.ceiling[2], `${piece}: ${levels.at(-1).triangles} triangles far away`);
      // Buildings reach into uneven ground.
      if (/^(building|frame)/.test(piece)) assert.ok(asset.bounds.min[1] <= -0.5, `${piece} has a foundation`);
      const names = (variant: string) => built.documents[`${piece}/${variant}`]?.getRoot().listNodes().filter((node) => node.getMesh()).map((node) => node.getName()).sort();
      if (piece.startsWith("person.")) {
        const animations = built.documents[`${piece}/default`]!.getRoot().listAnimations();
        assert.deepEqual(animations.map((animation) => animation.getName()).sort(), [...wastelandClips(piece)].sort(), `${piece}'s clips`);
        // Only a grown woman can be shown expecting a child, by a part a game leaves out otherwise.
        assert.deepEqual(asset.expecting, piece.endsWith(".woman") ? ["belly"] : undefined, `${piece} expecting`);
        // A clip that leaves a joint out would keep the pose of the clip before.
        const joints = (animation: (typeof animations)[number]) => [...new Set(animation.listChannels().filter((channel) => channel.getTargetPath() === "rotation").map((channel) => channel.getTargetNode()!.getName()))].sort();
        for (const animation of animations) assert.deepEqual(joints(animation), joints(animations[0]!), `${piece} ${animation.getName()} moves every joint`);
        for (const variant of ["lod1", "lod2"]) for (const name of names(variant)!) assert.ok(names("default")!.includes(name), `${piece} ${variant}: the clips know ${name}`);
      }
      if (piece.startsWith("vehicle.")) {
        // A wheel turns about its middle, as high as its radius.
        near(asset.bounds.min[1], 0, 0.02, `${piece} stands on its wheels`);
        for (const wheel of asset.wheels) assert.ok(asset.parts.find((part: any) => part.node === wheel).origin[1] > 0.3, `${piece} ${wheel} turns about its middle`);
      }
    }
    // A garb hangs on limbs that every figure of its sex has at every level, and says whose it is.
    for (const clan of WASTELAND_CLANS) {
      for (const sex of ["woman", "man"]) {
        const nodes = byKey[wastelandKey(`garb.${clan}.${sex}`)].parts.filter((part: any) => !part.layer);
        const limbs = byKey[wastelandKey(`person.soldier.${sex}`)].parts;
        for (const node of nodes) assert.deepEqual(limbs.find((limb: any) => limb.node === node.node)?.origin, node.origin, `${clan}'s ${sex} wears it on the ${node.node}`);
      }
      for (const piece of [`camp.${clan}`, `banner.${clan}`]) assert.ok(byKey[wastelandKey(piece)].parts.some((part: any) => part.layer === "tribe"), `${piece} has the tribe's colour`);
    }
    assert.ok(byKey[wastelandKey("vehicle.ram")].gun.muzzle[0] > 2, "the ram's gun reaches over its prow");
    for (const [name, solid] of Object.entries(WASTELAND_BUILDINGS)) {
      const { bounds, collisionProxies, doors } = byKey[wastelandKey(`building.${name}`)];
      assert.deepEqual(collisionProxies[0].size, [...solid], `${name} collides as in the simulation`);
      for (const axis of [0, 2]) near(bounds.max[axis] - bounds.min[axis], solid[axis]!, 0.9, `${name}'s footprint`);
      assert.ok(doors.length > 0, `${name} has a door`);
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
