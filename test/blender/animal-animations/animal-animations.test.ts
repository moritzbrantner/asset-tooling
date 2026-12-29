// The animal animation kit (docs/animal-animations.md): three animals, one from each kind of source, are built and packed. Their clips keep
// what the kit promises, and a clip that breaks a promise is caught. Skips without a Blender or with unhydrated sources.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { measureAnimal, type AnimalCatalogue } from "../../../src/animal-animations.js";
import { ANIMATION_CATALOGUE_ATTACHMENT, catalogueProblems } from "../../../src/animation-catalogue.js";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { readAssetBundleAttachment, readAssetBundleGltf, verifyAssetBundle, type GltfResourcesBundleManifest } from "../../../src/asset-bundle.js";
import { ANIMAL_DESCRIPTOR_ATTACHMENT, ANIMAL_DESCRIPTOR_SCHEMA, ANIMALS, animalKey, buildAnimalAnimations } from "../../../scripts/build-animal-animations.ts";

const root = path.resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const ONLY: readonly string[] = ["horse", "lamb", "chick"];
const storage: { entries: { sourceId: string; path: string }[] } = JSON.parse(await readFile(path.join(root, "catalog/storage.json"), "utf8"));
const pointers = await Promise.all(ANIMALS.filter(({ animal, sourceId }) => sourceId && ONLY.includes(animal)).map(async ({ sourceId }) =>
  (await readFile(path.join(root, storage.entries.find((entry) => entry.sourceId === sourceId)!.path))).subarray(0, 64).toString().startsWith("version https://git-lfs.github.com/spec/v1")));
const skip = !process.env.ASSET_TOOLING_BLENDER ? "set ASSET_TOOLING_BLENDER to a Blender" : pointers.some(Boolean) ? "requires the hydrated Quaternius animals (git lfs pull)" : false;

test("three animals build with clips that keep the kit's promises", { skip, timeout: 1_200_000 }, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "animal-animations-"));
  try {
    const built = await buildAnimalAnimations({ outDir, only: ONLY });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const manifest = (await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: "gltf-resources-v1" })).manifest as GltfResourcesBundleManifest;
    assert.deepEqual(manifest.assets.map(({ key }) => key).sort(), ONLY.map((animal) => `animal.${animal}`).sort());
    const first = animalKey(built.built[0]!.entry.animal);
    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, first, "default", ANIMAL_DESCRIPTOR_ATTACHMENT)).toString());
    assert.equal(descriptor.schema, ANIMAL_DESCRIPTOR_SCHEMA);
    for (const { entry, document, facts, measured } of built.built) {
      const key = animalKey(entry.animal);
      const catalogue = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, key, "default", ANIMATION_CATALOGUE_ATTACHMENT)).toString()) as AnimalCatalogue;
      assert.deepEqual(catalogueProblems(catalogue), []);
      const { gltf } = await readAssetBundleGltf(built.bundleDir, manifest, key, "default");
      const json = JSON.parse(gltf.toString());
      assert.deepEqual(json.animations.map(({ name }: { name: string }) => name).sort(), catalogue.clips.map(({ name }) => name).sort(), `${key}: the catalogue lists the file's clips`);
      assert.equal(json.materials.length, 1, `${key}: one material`);
      assert.ok(json.meshes[0].primitives[0].attributes.TANGENT !== undefined, `${key}: tangents for its normal map`);
      assert.ok(facts.triangles <= 900, `${key}: ${facts.triangles} triangles; the detail belongs in the maps`);
      assert.deepEqual(Object.values(measured).flatMap(({ problems }) => problems), []);
      const [walk, fast] = [catalogue.gaits[0]!.clips[0]!, catalogue.gaits[0]!.clips.at(-1)!];
      assert.ok(walk.name === "Walk" && fast.metresPerSecond > 1.8 * walk.metresPerSecond, `${key}: gaits from a walk to a run`);

      // The same file with a lie about it is refused.
      const lie = structuredClone(facts);
      lie.clips.Walk!.speed! *= 1.1;
      assert.match(measureAnimal(document, lie).Walk!.problems.join("\n"), /slides|its feet say/, `${key}: a wrong speed is caught`);
      const lifted = structuredClone(facts), leg = Object.keys(facts.feet)[0]!;
      lifted.clips.Walk!.contacts[leg] = [[0, facts.clips.Walk!.seconds]];
      assert.notEqual(measureAnimal(document, lifted).Walk!.problems.length, 0, `${key}: a foot said to stand while it swings is caught`);
      const backwards = structuredClone(facts);
      for (const name of Object.keys(backwards.bends)) backwards.bends[name] = (-backwards.bends[name]!) as 1 | -1;
      assert.match(measureAnimal(document, backwards).Walk!.problems.join("\n"), /bends the wrong way/, `${key}: a leg bent the wrong way is caught`);
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
