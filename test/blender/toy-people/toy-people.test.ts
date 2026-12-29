// The toy people's kit (docs/toy-people.md), built whole: everybody is one skinned mesh on the one material in three levels within the triangle limits, the
// clips move the people's joints, the tools have a place to sit, and the downloads share the atlas. Skips without a Blender or the motions.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { catalogueProblems } from "../../../src/animation-catalogue.js";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { readAssetBundleGltf, verifyAssetBundle, type GltfResourcesBundleManifest } from "../../../src/asset-bundle.js";
import { TOY_PEOPLE, TOY_SKELETON_OF } from "../../../src/toy-people-cast.js";
import { TOY_SKELETONS } from "../../../src/toy-people-clips.js";
import { TOY_MOTIONS } from "../../../src/toy-people-fit.js";
import { TOY_LEVELS, TOY_TRIANGLES, buildToyPeople, personKey, toyClipsKey } from "../../../scripts/build-toy-people.ts";

const root = path.resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const pointer = (await readFile(path.join(root, TOY_MOTIONS))).subarray(0, 24).toString("latin1").startsWith("version https://git-lfs");
const skip = !process.env.ASSET_TOOLING_BLENDER ? "set ASSET_TOOLING_BLENDER to a Blender" : pointer ? `requires the hydrated ${TOY_MOTIONS} (git lfs pull)` : false;

test("the whole kit builds and its people, clips and downloads fit together", { skip, timeout: 1_000_000 }, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "toy-people-"));
  try {
    const built = await buildToyPeople({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const manifest = (await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: "gltf-resources-v1" })).manifest as GltfResourcesBundleManifest;
    const read = async (key: string, variant: string) => JSON.parse((await readAssetBundleGltf(built.bundleDir, manifest, key, variant)).gltf.toString());
    const images = new Set<string>(), heights = new Map<string, number>(), everyday = new Map(await Promise.all(TOY_SKELETONS.map(async (skeleton) => [skeleton, await read(toyClipsKey(skeleton), "everyday")] as const)));
    for (const person of TOY_PEOPLE) for (const [level, variant] of TOY_LEVELS.entries()) {
      const json = await read(personKey(person.id), variant), [mesh] = json.meshes, [primitive] = mesh.primitives, name = `${person.id}/${variant}`;
      assert.deepEqual([json.meshes.length, mesh.primitives.length, json.materials.length], [1, 1, 1], `${name}: one draw call`);
      for (const attribute of ["POSITION", "NORMAL", "TEXCOORD_0", "COLOR_0", "_SLOT", "JOINTS_0", "WEIGHTS_0"]) assert.ok(attribute in primitive.attributes, `${name}: ${attribute}`);
      assert.ok(json.accessors[primitive.indices].count / 3 <= TOY_TRIANGLES[level]!, `${name}: triangles`);
      const { min, max } = json.accessors[primitive.attributes.POSITION];
      assert.ok(Math.abs(min[1]) < .006, `${name} stands on the ground: ${min[1]}`);
      images.add(json.images[0].uri);
      if (level) continue;
      heights.set(person.id, max[1] * (person.scale ?? 1));
      const joints = new Set(json.skins[0].joints.map((node: number) => json.nodes[node].name)), clips = everyday.get(TOY_SKELETON_OF[person.build]);
      for (const { name: clip, channels } of clips.animations) for (const { target } of channels) assert.ok(joints.has(clips.nodes[target.node].name), `${name}: ${clip} moves a joint it lacks`);
    }
    assert.equal(images.size, 1, "one atlas for everybody");
    assert.ok(heights.get("visitor-girl")! < .8 * heights.get("visitor-mum")!, "a child is smaller than a grown-up");
    for (const skeleton of TOY_SKELETONS) assert.deepEqual(catalogueProblems(built.figures[skeleton].catalogue), []);
    // A game's whole share is small: the zoo's people near and far, the clips of three skeletons, the tools and the atlas.
    const share = built.downloads.listed.filter(({ key, variant }) => (/person\.(visitor|keeper|janitor|mechanic|vendor)-/.test(key) && variant !== "default") || (/clips\./.test(key) && variant !== "raid") || (/props/.test(key) && variant === "lod1"));
    const beside = new Set(await readdir(outDir));
    for (const file of built.downloads.sizes.keys()) assert.ok(beside.has(file), `${file} lies beside the tar, where the release takes it from`);
    const bytes = [...new Set(share.flatMap(({ files, textures }) => [...files, ...textures]))].reduce((sum: number, file: string) => sum + built.downloads.sizes.get(file)!, 0);
    assert.ok(bytes > 1e6 && bytes < 4e6, `the zoo loads ${(bytes / 1e6).toFixed(1)} MB`);
  } finally { await rm(outDir, { recursive: true, force: true }); }
});
