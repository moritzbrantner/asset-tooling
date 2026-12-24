// The skinned bake's proof (#1324, docs/kit-standard.md#creatures-and-characters): a Greyhaven animal as wildlife.py
// builds it uncoated, and the same mesh, rig and clips in a painted coat baked by adapters/blender/wildlife_coat.py. A review build
// only: the greyhaven-wildlife release has the coat of adapters/blender/wildlife_sculpts.py, which the owner approved (#968).
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-wildlife-coat.ts --out <directory>
// It writes <directory>/<animal>/before/<animal>.glb and <directory>/<animal>/after/<animal>.glb; scripts/review-creature.py
// renders the two side by side. The source payload needs git lfs pull --include="assets/canonical/quaternius.ultimate-animated-animals-deer-glb/**".
import path from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolveAssetObject } from "../src/asset-store.js";
import { blenderScriptSpec, runBlenderRecipe } from "../src/blender-recipe-run.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { createAssetCatalog } from "../src/catalog.js";
import { importAssetCatalogStorageSource } from "../src/catalog-storage.js";
import { createWildAnimalAssetSpec, WILD_ANIMALS, wildKey } from "./build-greyhaven-wildlife.js";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
/** The coats wildlife_coat.py has, each with the kit standard's map size for its animal's size class. */
export const COATED = [{ animal: "doe", textureSize: 512 }] as const;
const BAKE_SAMPLES = 8;

export async function buildWildlifeCoat({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const read = async (file: string) => JSON.parse(await readFile(path.join(ROOT, file), "utf8"));
  const [providers, sources, storage] = await Promise.all(["catalog/providers.json", "catalog/sources.json", "catalog/storage.json"].map(read));
  const catalog = createAssetCatalog({ providers: providers.providers, sources: sources.sources });
  const [wildlife, farm, coat, bake] = await Promise.all([readBlenderRecipeSource("wildlife.py"), readBlenderRecipeSource("farm_animals.py"),
    readBlenderRecipeSource("wildlife_coat.py"), readBlenderRecipeSource("skinned_bake.py")]);
  const built = [];
  for (const { animal, textureSize } of COATED) {
    const entry = WILD_ANIMALS.find((item) => item.animal === animal)!;
    const { asset: source } = await importAssetCatalogStorageSource({ catalog, storage, sourceId: entry.sourceId!, storageRoot: ROOT, objectStoreRoot: root });
    log(`${wildKey(animal)}: wildlife.py (uncoated)`);
    const before = await runBlenderRecipe(root, {
      workspace: path.join(root, animal, "before"),
      files: { "wildlife.py": wildlife.bytes, "farm_animals.py": farm.bytes, [entry.file!]: await resolveAssetObject(root, source) },
      spec: createWildAnimalAssetSpec({ animal, file: entry.file, sourceSha256: source.sha256, scriptSha256: wildlife.sha256, farmSha256: farm.sha256, blenderVersion: wildlife.blenderVersion }),
    });
    log(`${wildKey(animal)}: wildlife_coat.py (paint and bake)`);
    const after = await runBlenderRecipe(root, {
      workspace: path.join(root, animal, "after"),
      files: { "wildlife_coat.py": coat.bytes, "skinned_bake.py": bake.bytes, "source.glb": await resolveAssetObject(root, before.glb) },
      spec: blenderScriptSpec({ assetId: wildKey(animal), blenderVersion: coat.blenderVersion,
        inputs: { script: { path: "wildlife_coat.py", sha256: coat.sha256 }, bake: { path: "skinned_bake.py", sha256: bake.sha256 }, source: { path: "source.glb", sha256: before.glb.sha256 } },
        // approximate: a few baked texels may differ by some levels between runs (skinned_bake.py)
        arguments: { schemaVersion: 1, animal, textureSize, bakeSamples: BAKE_SAMPLES }, output: `${animal}.glb`, reproducibility: "approximate" }),
    });
    built.push({ animal, textureSize, before: path.join(root, animal, "before", `${animal}.glb`), after: path.join(root, animal, "after", `${animal}.glb`), observations: after.observations });
  }
  return built;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== "--out") {
    console.error("Usage: ASSET_TOOLING_BLENDER=<blender> bun scripts/build-wildlife-coat.ts --out <directory>");
    process.exit(2);
  }
  console.log(JSON.stringify(await buildWildlifeCoat({ outDir: args[1]!, log: (line) => console.error(`[coat] ${line}`) }), null, 2));
}
