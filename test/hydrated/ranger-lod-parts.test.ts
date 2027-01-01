// #907: the committed Ranger LOD part candidates (review/ranger-lod-parts, docs/ranger-lod-pilot.md) verify against
// their manifests, one per part: the male body and each of the seven Ranger garments, on one shared rig.
// Their levels are index-only: every level carries LOD0's vertices, skins and morph targets unchanged and only fewer
// triangles, and each garment's layering evidence covers every body level. Needs the candidates' GLBs hydrated from
// Git LFS; skips on pointers unless ASSET_TOOLING_REQUIRE_HYDRATED_STORAGE=1 (the hosted canonical-storage job).
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { verifyProductionCandidate } from "../../src/production-candidate.js";

const root = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const parts = path.join(root, "review", "ranger-lod-parts");
const GARMENTS = ["hood", "tunic", "pauldron", "bracers", "belts", "trousers", "boots"];
const IDS = ["humanoid.body.male", ...GARMENTS.map((garment) => `humanoid-clothing.ranger.${garment}.male`)];
const REQUIRE_HYDRATED = process.env.ASSET_TOOLING_REQUIRE_HYDRATED_STORAGE === "1";
const head = (await readFile(path.join(parts, IDS[0]!, "lod0.glb"))).subarray(0, 40).toString("latin1");
const pointer = head.startsWith("version https://git-lfs");
if (pointer && REQUIRE_HYDRATED) throw new Error("review/ranger-lod-parts GLBs are Git LFS pointers; hydrate them");

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const shape = async (file: string) => {
  const document = await io.read(file);
  return document.getRoot().listNodes().filter((node) => node.getMesh()).map((node) => ({
    node: node.getName(),
    joints: node.getSkin()!.listJoints().map((joint) => joint.getName()),
    primitives: node.getMesh()!.listPrimitives().map((primitive) => ({
      material: primitive.getMaterial()?.getName(),
      vertices: primitive.getAttribute("POSITION")!.getCount(),
      targets: primitive.listTargets().length,
      weights: Array.from(primitive.getAttribute("WEIGHTS_0")!.getArray()!.slice(0, 64)),
    })),
  }));
};

for (const id of IDS) {
  test(`the Ranger LOD part ${id} verifies and its levels are index-only`, { skip: pointer && "Git LFS payloads are not hydrated" }, async () => {
    const dir = path.join(parts, id);
    // As recorded, not against today's recipes: the release files they were built from were replaced in place.
    const { manifest } = await verifyProductionCandidate(dir);
    assert.equal(manifest.logicalAssetId, id);
    assert.deepEqual(manifest.profile.facets, id === IDS[0] ? ["skinned"] : ["modular-equipment", "skinned"]);
    assert.ok(manifest.technicalChecks.every((check) => check.status === "pass"));
    // #914: each part carries the body's clip libraries kept inside the joint limits, and the check measured them.
    assert.deepEqual(manifest.clips, ["base", "bow", "strike"].map((name) => `clips/humanoid.body.male.clips.${name}.glb`));
    assert.ok(manifest.technicalChecks.some((check) => check.id === "joint-limits"));
    const [lod0, lod1, lod2] = manifest.lods;
    assert.ok(lod1!.triangles <= lod0!.triangles * 0.5 && lod2!.triangles <= lod1!.triangles * 0.5);
    const reference = await shape(path.join(dir, lod0!.path));
    for (const level of [lod1!, lod2!]) assert.deepEqual(await shape(path.join(dir, level.path)), reference, `${level.path} shares LOD0's vertices, skins and morph targets`);
    if (id !== IDS[0]) {
      const layering = JSON.parse(await readFile(path.join(dir, "evidence", "layering.json"), "utf8"));
      assert.equal(layering.inner.part, IDS[0]);
      assert.deepEqual(layering.pairs.map((pair: { innerLevel: number; outerLevel: number }) => `${pair.innerLevel}/${pair.outerLevel}`), ["0/0", "0/1", "0/2", "1/0", "1/1", "1/2", "2/0", "2/1", "2/2"]);
    }
  });
}
