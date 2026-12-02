// #896: the committed Ranger LOD pilot candidate (review/ranger-lod-pilot, docs/ranger-lod-pilot.md) verifies against its
// manifest and recipes, and its levels are index-only: every level carries LOD0's vertices, skins and morph targets
// unchanged and only fewer triangles. Needs the candidate's GLBs hydrated from Git LFS; skips on pointers unless
// ASSET_TOOLING_REQUIRE_HYDRATED_STORAGE=1 (the hosted canonical-storage job).
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { verifyProductionCandidate } from "../../src/production-candidate.js";

const root = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const candidate = path.join(root, "review", "ranger-lod-pilot");
const REQUIRE_HYDRATED = process.env.ASSET_TOOLING_REQUIRE_HYDRATED_STORAGE === "1";
const head = (await readFile(path.join(candidate, "lod0.glb"))).subarray(0, 40).toString("latin1");
const pointer = head.startsWith("version https://git-lfs");
if (pointer && REQUIRE_HYDRATED) throw new Error("review/ranger-lod-pilot/lod0.glb is a Git LFS pointer; hydrate it");

test("the Ranger LOD pilot verifies and its levels are index-only", { skip: pointer && "Git LFS payloads are not hydrated" }, async () => {
  const { manifest } = await verifyProductionCandidate(candidate, { repositoryRoot: root });
  assert.equal(manifest.logicalAssetId, "humanoid.ranger.male.dressed");
  assert.deepEqual(manifest.profile.facets, ["modular-equipment", "skinned"]);
  assert.ok(manifest.technicalChecks.every((check) => check.status === "pass"));
  const [lod0, ...levels] = manifest.lods;
  assert.ok(levels[0]!.triangles <= lod0!.triangles * 0.5 && levels[1]!.triangles <= lod0!.triangles * 0.2);

  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const shape = async (file: string) => {
    const document = await io.read(path.join(candidate, file));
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
  const reference = await shape(lod0!.path);
  for (const level of levels) assert.deepEqual(await shape(level.path), reference, `${level.path} shares LOD0's vertices, skins and morph targets`);
});
