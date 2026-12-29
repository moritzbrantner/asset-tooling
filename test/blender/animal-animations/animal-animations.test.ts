// The animal animation kit (docs/animal-animations.md): one animal from each kind of source and a cartoon one are built and packed. Their clips keep
// what the kit promises, and a clip that breaks a promise is caught. Skips without a Blender or with unhydrated sources.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { measureAnimal, type AnimalCatalogue } from "../../../src/animal-animations.js";
import { ANIMATION_CATALOGUE_ATTACHMENT, catalogueProblems } from "../../../src/animation-catalogue.js";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { readAssetBundleAttachment, readAssetBundleGltf, verifyAssetBundle, type GltfResourcesBundleManifest } from "../../../src/asset-bundle.js";
import { ANIMAL_DESCRIPTOR_ATTACHMENT, ANIMAL_DESCRIPTOR_SCHEMA, ANIMALS, ZOO_GAITS_VARIANT, buildAnimalAnimations } from "../../../scripts/build-animal-animations.ts";

const root = path.resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const ONLY: readonly string[] = ["horse", "lamb", "crow", "zoo-zebra"];
const storage: { entries: { sourceId: string; path: string }[] } = JSON.parse(await readFile(path.join(root, "catalog/storage.json"), "utf8"));
const pointers = await Promise.all(ANIMALS.filter(({ animal, sourceId }) => sourceId && ONLY.includes(animal)).map(async ({ sourceId }) =>
  (await readFile(path.join(root, storage.entries.find((entry) => entry.sourceId === sourceId)!.path))).subarray(0, 64).toString().startsWith("version https://git-lfs.github.com/spec/v1")));
const skip = !process.env.ASSET_TOOLING_BLENDER ? "set ASSET_TOOLING_BLENDER to a Blender" : pointers.some(Boolean) ? "requires the hydrated Quaternius animals (git lfs pull)" : false;

test("four animals build with clips that keep the kit's promises", { skip, timeout: 1_200_000 }, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "animal-animations-"));
  try {
    const built = await buildAnimalAnimations({ outDir, only: ONLY });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const manifest = (await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: "gltf-resources-v1" })).manifest as GltfResourcesBundleManifest;
    assert.deepEqual(manifest.assets.map(({ key }) => key).sort(), ["animal.crow", "animal.horse", "animal.lamb", "zoo.animal.zebra"]);
    const first = built.built[0]!.key;
    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, first, "default", ANIMAL_DESCRIPTOR_ATTACHMENT)).toString());
    assert.equal(descriptor.schema, ANIMAL_DESCRIPTOR_SCHEMA);
    for (const { key, variant, document, facts, measured } of built.built) {
      const cartoon = variant === ZOO_GAITS_VARIANT, step = cartoon ? "walk" : "Walk";
      const catalogue = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, key, variant, ANIMATION_CATALOGUE_ATTACHMENT)).toString()) as AnimalCatalogue;
      assert.deepEqual(catalogueProblems(catalogue), []);
      const { gltf } = await readAssetBundleGltf(built.bundleDir, manifest, key, variant);
      const json = JSON.parse(gltf.toString());
      assert.deepEqual(json.animations.map(({ name }: { name: string }) => name).sort(), catalogue.clips.map(({ name }) => name).sort(), `${key}: the catalogue lists the file's clips`);
      assert.equal(json.materials.length, 1, `${key}: one material`);
      if (!cartoon) assert.ok(json.meshes[0].primitives[0].attributes.TANGENT !== undefined, `${key}: tangents for its normal map`);
      if (!cartoon) assert.ok(facts.triangles <= 900, `${key}: ${facts.triangles} triangles; the detail belongs in the maps`);
      assert.deepEqual(Object.values(measured).flatMap(({ problems }) => problems), []);
      const [walk, fast] = [catalogue.gaits[0]!.clips[0]!, catalogue.gaits[0]!.clips.at(-1)!];
      assert.ok(walk.name === step && fast.metresPerSecond > 1.8 * walk.metresPerSecond, `${key}: gaits from a walk to a run`);

      // The same file with a lie about it is refused.
      const lie = structuredClone(facts);
      lie.clips[step]!.speed! *= 1.1;
      assert.match(measureAnimal(document, lie)[step]!.problems.join("\n"), /slides|its feet say/, `${key}: a wrong speed is caught`);
      const lifted = structuredClone(facts), leg = Object.keys(facts.feet)[0]!;
      lifted.clips[step]!.contacts[leg] = [[0, facts.clips[step]!.seconds]];
      assert.notEqual(measureAnimal(document, lifted)[step]!.problems.length, 0, `${key}: a foot said to stand while it swings is caught`);
      const backwards = structuredClone(facts);
      for (const name of Object.keys(backwards.bends)) backwards.bends[name] = (-backwards.bends[name]!) as 1 | -1;
      assert.match(measureAnimal(document, backwards)[step]!.problems.join("\n"), /bends the wrong way/, `${key}: a leg bent the wrong way is caught`);
    }
    // A flier leaves the ground, and the downloads at the top of the build, where the publisher takes them from, hold every entry.
    const crow = built.built.find(({ key }) => key === "animal.crow")!.catalogue.clips.find(({ name }) => name === "TakeOff")!;
    assert.ok(crow.removedTravel![1] > 0.3 && crow.before!.includes("Fly"), "the crow climbs into its flight");
    const index = JSON.parse(await readFile(path.join(outDir, "animal-animations.index.json"), "utf8"));
    assert.equal(index.entries.length, ONLY.length);
    for (const { files } of index.entries) for (const file of files) assert.ok((await stat(path.join(outDir, file))).size > 0, file);
    assert.ok(index.entries.every(({ bytes }: { bytes: number }) => bytes < 1.2e6), "an animal is a small download");
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
