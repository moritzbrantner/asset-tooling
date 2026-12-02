/**
 * The terrain workbench's export (#881): one self-contained JSON file with the terrain recipe, the material transition
 * recipe and the bytes of every saved guide the recipe declares. `bun examples/terrain-patches/build-materials.ts`
 * rebuilds the same patches and weights from it, so what the workbench shows can be reproduced from the file alone.
 * Guide bytes are verified against the recipe's declared SHA-256 and length when the export is written and again when
 * it is read. Docs: docs/terrain-workbench.md#export.
 */
import { loadTerrainPatchGuides, normalizeTerrainPatchRecipe, type TerrainPatchGuides, type TerrainPatchRecipe } from "./terrain-patch-recipes.js";
import { normalizeTerrainMaterialRecipe, type TerrainMaterialRecipe } from "./terrain-material-transitions.js";

export const TERRAIN_WORKBENCH_EXPORT_SCHEMA = "terrain-workbench-export-v1";

export type TerrainWorkbenchExport = {
  schema: typeof TERRAIN_WORKBENCH_EXPORT_SCHEMA;
  recipe: TerrainPatchRecipe;
  materials: TerrainMaterialRecipe;
  /** Declared guide file path → its bytes in base64. Exactly the files the recipe declares. */
  guides: Record<string, string>;
};

const CHUNK = 0x8000;
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(binary);
}
export function base64ToBytes(text: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) throw new Error("guide bytes are not base64");
  const binary = atob(text), out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/** Builds the export. `read` returns a declared guide file's bytes; each is verified before it is embedded. */
export function createTerrainWorkbenchExport(recipeValue: unknown, materialsValue: unknown, read: (file: string) => Uint8Array | undefined): TerrainWorkbenchExport {
  const recipe = normalizeTerrainPatchRecipe(recipeValue), materials = normalizeTerrainMaterialRecipe(materialsValue, recipe);
  loadTerrainPatchGuides(recipe, read);
  const guides = Object.fromEntries(Object.values(recipe.guides ?? {}).map((guide) => [guide.file, bytesToBase64(read(guide.file)!)]));
  return { schema: TERRAIN_WORKBENCH_EXPORT_SCHEMA, recipe, materials, guides };
}

/** Reads an export: the normalized recipes, the verified guides and their raw bytes by declared path. */
export function readTerrainWorkbenchExport(value: unknown): { recipe: TerrainPatchRecipe; materials: TerrainMaterialRecipe; guides: TerrainPatchGuides; files: Record<string, Uint8Array> } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("a terrain workbench export must be an object");
  const raw = value as Record<string, unknown>;
  for (const key of Object.keys(raw)) if (!["schema", "recipe", "materials", "guides"].includes(key)) throw new Error(`terrain workbench export has unknown field ${key}`);
  if (raw.schema !== TERRAIN_WORKBENCH_EXPORT_SCHEMA) throw new Error(`schema must be ${TERRAIN_WORKBENCH_EXPORT_SCHEMA}`);
  const recipe = normalizeTerrainPatchRecipe(raw.recipe), materials = normalizeTerrainMaterialRecipe(raw.materials, recipe);
  if (typeof raw.guides !== "object" || raw.guides === null || Array.isArray(raw.guides)) throw new Error("guides must be an object of base64 files");
  const declared = new Set(Object.values(recipe.guides ?? {}).map((guide) => guide.file));
  const files: Record<string, Uint8Array> = {};
  for (const [file, text] of Object.entries(raw.guides as Record<string, unknown>)) {
    if (!declared.has(file)) throw new Error(`guides has '${file}', which the recipe does not declare`);
    if (typeof text !== "string") throw new Error(`guides['${file}'] must be base64`);
    files[file] = base64ToBytes(text);
  }
  const guides = loadTerrainPatchGuides(recipe, (file) => files[file]);
  return { recipe, materials, guides, files };
}
