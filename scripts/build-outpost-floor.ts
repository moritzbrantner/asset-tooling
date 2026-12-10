// Build a standalone Outpost plank tile from the Marshal-house board construction.
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { buildKitPart, exportKitBundle, ktx2Asset, runKitCli, takeKitRecipePath, withKtx2Cache } from "../src/kit-bundle.js";

export const FLOOR_KEY = "outpost-floor.kit.tile";
export const FLOOR_TAR = "outpost-floor.kit.tar";
export async function buildOutpostFloor({ outDir, log = () => {}, replay }: { outDir: string; log?: (line: string) => void; replay?: unknown }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const [floor, outpost, common] = await Promise.all([readBlenderRecipeSource("outpost_floor.py"), readBlenderRecipeSource("outpost.py"), readBlenderRecipeSource("kit_common.py")]);
  const recipe = { schema: "outpost-floor-recipe-v1", key: FLOOR_KEY, panel: { width: 1, depth: 1, top: 0.02, grain: "+X", boardWidth: 0.2, jointWidth: 0.008 }, sources: { floor: floor.sha256, outpost: outpost.sha256, common: common.sha256 } };
  if (replay !== undefined && !isDeepStrictEqual(replay, recipe)) throw new Error("Floor replay recipe does not match these producer sources and panel settings");
  const spec = blenderScriptSpec({ assetId: FLOOR_KEY, blenderVersion: floor.blenderVersion, output: "floor.glb",
    inputs: { script: { path: "outpost_floor.py", sha256: floor.sha256 }, outpost: { path: "outpost.py", sha256: outpost.sha256 }, common: { path: "kit_common.py", sha256: common.sha256 } },
    arguments: { schemaVersion: 1 } });
  log("generate the Outpost plank panel");
  const part = await buildKitPart(root, { workspace: path.join(root, "floor"), spec,
    files: { "outpost_floor.py": floor.bytes, "outpost.py": outpost.bytes, "kit_common.py": common.bytes } });
  const asset = await withKtx2Cache("outpost-floor", (cache) => ktx2Asset(root, part.asset, cache));
  const result = await exportKitBundle(root, { tarName: FLOOR_TAR, log, invocation: {
    parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: [{ key: FLOOR_KEY, variant: "default" }] }, inputs: { assets: [asset] },
  } });
  await writeFile(path.join(root, "recipe.json"), JSON.stringify(recipe, null, 2) + "\n");
  return { ...result, descriptor: recipe, lineage: { recipe, blenderVersion: floor.blenderVersion } };
}
if (import.meta.main) {
  const recipePath = takeKitRecipePath(process.argv);
  const replay = recipePath ? JSON.parse(await readFile(recipePath, "utf8")) : undefined;
  await runKitCli("scripts/build-outpost-floor.ts", "outpost-floor", (options) => buildOutpostFloor({ ...options, ...(replay === undefined ? {} : { replay }) }), { recipe: true });
}
