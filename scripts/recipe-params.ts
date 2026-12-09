// The read side of the recipe parameter manifests (#1042, docs/recipe-manifests.md):
//
//   bun scripts/recipe-params.ts
//       Every recipe-manifest-v1 manifest under assets/recipes: its recipe, label and path.
//   bun scripts/recipe-params.ts <recipe | manifest path>
//       One recipe's parameters as JSON (recipe-parameters-v1): its lockable components and their stage ids, seed groups,
//       forms and settings, and every piece's own parameter list, each descriptor with the piece's value.
//
// What a workbench (#1014) or the recipe server (#1041) lists. The manifest is validated first; an invalid one exits 1
// with its JSON path. (The Outpost house family keeps its own format: `bun scripts/build-outpost-house.ts params`.)
import path from "node:path";
import { readFile, readdir } from "node:fs/promises";
import { RECIPE_MANIFEST_SCHEMA, recipeParameters, validateRecipeManifest } from "../src/recipe-manifest.js";

const ROOT = path.resolve(import.meta.dir, "..");
/** Where the recipes' manifests live, repository-relative. */
export const RECIPE_MANIFESTS = "assets/recipes";

/** Every recipe-manifest-v1 manifest: recipe id, label and repository-relative path. */
export async function listRecipeManifests(root = ROOT) {
  const out: { recipe: string; label: string; path: string }[] = [];
  for (const name of (await readdir(path.join(root, RECIPE_MANIFESTS))).filter((file) => file.endsWith(".json")).sort()) {
    const value = JSON.parse(await readFile(path.join(root, RECIPE_MANIFESTS, name), "utf8"));
    if (value?.schema === RECIPE_MANIFEST_SCHEMA) out.push({ recipe: value.recipe, label: value.label, path: `${RECIPE_MANIFESTS}/${name}` });
  }
  return out;
}

/** One recipe's parameter listing, by recipe id or manifest path. */
export async function readRecipeParameters(target: string, root = ROOT) {
  const listed = (await listRecipeManifests(root)).find((entry) => entry.recipe === target);
  const file = listed ? path.join(root, listed.path) : path.resolve(target);
  return recipeParameters(validateRecipeManifest(JSON.parse(await readFile(file, "utf8"))));
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  try {
    if (args.length > 1) throw new Error("usage: bun scripts/recipe-params.ts [<recipe> | <manifest path>]");
    console.log(JSON.stringify(args.length ? await readRecipeParameters(args[0]!) : { recipes: await listRecipeManifests() }, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
