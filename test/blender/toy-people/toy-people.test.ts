// The toy people's kit (docs/toy-people.md), built whole: everybody is one skinned mesh on the one material in three levels within the triangle limits, the
// clips move the people's joints, the tools have a place to sit, and the downloads share the atlas. Skips without a Blender or the motions.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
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

/** How much of the head's top is bare skin, seen straight from above, as the zoo and the farm see everybody. */
async function baldness(file: string): Promise<number> {
  const document = await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder }).read(file);
  const primitive = document.getRoot().listMeshes()[0]!.listPrimitives()[0]!, position = primitive.getAttribute("POSITION")!, slot = primitive.getAttribute("_SLOT")!, index = primitive.getIndices()!;
  const points = Array.from({ length: position.getCount() }, (_, i) => position.getElement(i, []) as number[]), top = Math.max(...points.map(([, y]) => y!)), tall = top - Math.min(...points.map(([, y]) => y!));
  const head = Array.from({ length: index.getCount() / 3 }, (_, t) => [0, 1, 2].map((k) => index.getScalar(t * 3 + k))).filter((corners) => corners.some((i) => points[i]![1]! > top - .2 * tall));
  let bare = 0, seen = 0;
  for (let x = -.09; x <= .09; x += .0125) for (let z = -.09; z <= .06; z += .0125) {
    let best = -Infinity, skin = false;
    for (const [a, b, c] of head) {
      const [p, q, r] = [points[a!]!, points[b!]!, points[c!]!], [px, pz, u, v] = [x * tall, z * tall, [q[0]! - p[0]!, q[2]! - p[2]!], [r[0]! - p[0]!, r[2]! - p[2]!]] as const, area = u[0]! * v[1]! - u[1]! * v[0]!;
      const s = ((px - p[0]!) * v[1]! - (pz - p[2]!) * v[0]!) / area, t = (u[0]! * (pz - p[2]!) - u[1]! * (px - p[0]!)) / area;
      if (!(s >= 0 && t >= 0 && s + t <= 1)) continue;
      const y = p[1]! + s * (q[1]! - p[1]!) + t * (r[1]! - p[1]!);
      if (y > best) { best = y; skin = slot.getScalar(a!) === 1; }
    }
    if (best > -Infinity) { seen += 1; bare += Number(skin); }
  }
  return bare / seen;
}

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
      const bare = await baldness(path.join(outDir, `${personKey(person.id)}.${variant}.glb`));
      assert.ok(bare < .03, `${name}: ${(bare * 100).toFixed(0)}% of the crown is bare`);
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
