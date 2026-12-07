// Measures a piece's level-of-detail silhouettes against LOD0 at their switches (#960) with
// adapters/blender/lod_silhouette.py, for the `silhouette` of each level in a kit-lod-chain-v1 `lodChain`.
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { canonicalJson } from "./canonical.js";
import { generateAsset } from "./core.js";
import { blenderScriptSpec, type BlenderSpecInput } from "./blender-script-spec.js";
import { readBlenderRecipeSource } from "./blender-recipe-source.js";
import { sha256Bytes } from "./hash.js";
import { LOD_SILHOUETTE, silhouettePixels, withSilhouettes, type LodChain } from "./kit-lod-policy.js";

export type MeasuredSilhouette = { input: string; pixels: number; iou: number; views: number[] };

/**
 * Renders LOD0 (`glbs[chain.levels[0].variant]`) against every later level of `chain` at the pixel size of that
 * level's switch (silhouettePixels), from the policy's views, in one Blender run in `workspace`, and returns the chain
 * with each level's measured silhouette plus the recipe's observations as provenance.
 */
export async function measureLodSilhouettes(chain: LodChain, glbs: Record<string, Uint8Array>, { workspace, assetId, samples = 16 }: {
  workspace: string; assetId: string; samples?: number;
}): Promise<{ chain: LodChain; observations: { recipe: string; levels: MeasuredSilhouette[] }; script: { path: string; sha256: string } }> {
  const recipe = await readBlenderRecipeSource("lod_silhouette.py");
  const files: Record<string, Uint8Array> = { "lod_silhouette.py": recipe.bytes };
  const inputs: { script: BlenderSpecInput } & Record<string, BlenderSpecInput> = { script: { path: "lod_silhouette.py", sha256: recipe.sha256 } };
  const name = (index: number) => index ? `level${index}` : "lod0";
  chain.levels.forEach((level, index) => {
    const bytes = glbs[level.variant];
    if (!bytes) throw new Error(`${assetId}: no GLB for variant '${level.variant}'`);
    files[`${name(index)}.glb`] = bytes;
    inputs[name(index)] = { path: `${name(index)}.glb`, sha256: sha256Bytes(bytes) };
  });
  const levels = chain.levels.slice(1).map((_level, at) => ({ input: name(at + 1), pixels: silhouettePixels(chain, at + 1) }));
  await mkdir(workspace, { recursive: true });
  for (const [file, bytes] of Object.entries(files)) await writeFile(path.join(workspace, file), bytes);
  const spec = blenderScriptSpec({
    assetId, inputs, blenderVersion: recipe.blenderVersion, output: "silhouette.json",
    arguments: { schemaVersion: 1, levels, views: LOD_SILHOUETTE.views, samples },
  });
  const specPath = path.join(workspace, "asset.json");
  await writeFile(specPath, `${canonicalJson(spec)}\n`);
  const generated = await generateAsset(specPath);
  const observations = (generated.receipt.observations as { script: { recipe: string; levels: MeasuredSilhouette[] } }).script;
  return {
    chain: withSilhouettes(chain, observations.levels.map(({ iou, pixels }) => ({ iou, pixels }))),
    observations,
    script: { path: "adapters/blender/lod_silhouette.py", sha256: recipe.sha256 },
  };
}
