// The settlement fence's own build steps (#970, docs/settlement-props.md#the-fence): the inputs its run of
// adapters/blender/settlement_props.py declares besides every prop's (settlement_fence.py, the village garden recipe it
// builds with, the CC0 planks photograph and the high-to-low recipes that bake it in that run), and the levels the
// release collapses from the baked mesh. mmorpg stands about a thousand of these bays, so its cost is counted.
import { NodeIO } from "@gltf-transform/core";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import type { BlenderSpecInput } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { executeGltfProductionImportOperation } from "../src/gltf-production-operations.js";
import { sha256Bytes } from "../src/hash.js";
import { markHighToLow, runHighToLow } from "../src/high-to-low.js";
import { single, triangles, type KitPart } from "../src/kit-bundle.js";
import { KIT_LOD_POLICY, LOD_IRREDUCIBLE_TRIANGLES } from "../src/kit-lod-policy.js";
import { FITTED_LOD_LEVELS, FITTED_LOD_VARIANTS, FITTED_VALIDATOR_WARNINGS, importCatalogSources, lodsOf, measuredChain, type FittedLevel } from "./fitted-kit.ts";

/** The catalogued CC0 photograph the garden's oak is cut from. */
export const FENCE_WOOD = "poly-haven.old-planks-02-diff-2k-jpg";
/** The Python inputs of the fence's run, by the names settlement_props.py declares (`FENCE_INPUTS`). */
export const FENCE_RECIPES = { fence: "settlement_fence.py", garden: "village_garden.py", highToLow: "high_to_low.py", lodBake: "lod_bake.py" } as const;
const WOOD_FILE = "wood.jpg";
/**
 * One coarser level: its share of LOD0, and where LOD0 ends for a piece up to 1 m across, scaled with the bay's 2 m
 * (docs/levels-of-detail.md#kit-lod-policy). The bay is small enough that a quarter of it is already an irreducible level,
 * and half of that lost the thin rails' silhouette.
 */
export const FENCE_LOD_CHAIN = { ratios: [0.27], distances: [60] } as const;
/** An object-space normal map needs no tangents. */
export const FENCE_VALIDATOR_WARNINGS = FITTED_VALIDATOR_WARNINGS;
/** The descriptor's rule for a prop with `lods`; one without is its `default` entry at every distance. */
export const SETTLEMENT_LOD_SELECTION = {
  metric: KIT_LOD_POLICY.metric, referenceFovYDegrees: KIT_LOD_POLICY.referenceFovYDegrees,
  rule: "An asset without lods has one level, its default entry. For one with lods, use the first level whose minScreenSize is at most the asset's projected bounding-sphere diameter divided by the viewport height (radius / (distance * tan(fovY / 2)), scaled by the instance scale). referenceMaxDistance is the distance in metres at which that level ends for an unscaled instance at referenceFovYDegrees; null for the last.",
} as const;

/** The declared inputs with the bytes their files hold, and the lineage a recipe records of them. */
export async function fenceSources(root: string) {
  const { wood } = await importCatalogSources(root, { wood: FENCE_WOOD });
  const files: Record<string, Uint8Array> = { [WOOD_FILE]: wood.bytes };
  const inputs: Record<string, BlenderSpecInput> = { wood: { path: WOOD_FILE, sha256: sha256Bytes(wood.bytes) } };
  const recipe: Record<string, unknown> = { wood: { id: wood.id, license: wood.license, url: wood.url, sha256: inputs.wood!.sha256 } };
  for (const [name, file] of Object.entries(FENCE_RECIPES)) {
    const source = await readBlenderRecipeSource(file);
    files[file] = source.bytes;
    inputs[name] = { path: file, sha256: source.sha256 };
    recipe[name] = { script: `adapters/blender/${file}`, sha256: source.sha256 };
  }
  return { files, inputs, recipe };
}

/**
 * The fence's coarser level, collapsed from its baked mesh so it reads the one bake (an object-space map does not
 * depend on the mesh's normals), and its measured chain in the `lods` format.
 */
export async function fenceLevels(root: string, key: string, lod0: KitPart, log: (line: string) => void) {
  const io = new NodeIO();
  const images = new Map(lod0.document.getRoot().listTextures().map((texture) => [texture.getName(), texture.getImage()!]));
  const material = lod0.document.getRoot().listMaterials()[0]!.getName();
  const full = triangles(lod0.document);
  const levels: FittedLevel[] = [{ variant: "default", level: "lod0", asset: lod0.asset, document: lod0.document }];
  for (const ratio of FENCE_LOD_CHAIN.ratios) {
    const previous = triangles(levels.at(-1)!.document);
    if (previous <= LOD_IRREDUCIBLE_TRIANGLES) break;
    const target = Math.min(Math.floor(previous / 2), Math.round(full * ratio));
    log(`${key}: ${FITTED_LOD_VARIANTS[levels.length]} at ${target} triangles (mesh.high-to-low.simplify@1)`);
    const collapsed = await runHighToLow(root, "simplify", { parameters: { triangles: target }, inputs: { mesh: lod0.asset } });
    const imported = single(await executeGltfProductionImportOperation(root, { inputs: { source: collapsed.asset }, parameters: { policy: { allowedValidatorWarnings: FENCE_VALIDATOR_WARNINGS } } }));
    const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, imported)));
    for (const each of document.getRoot().listMaterials()) markHighToLow(each.setName(material));
    for (const texture of document.getRoot().listTextures()) {
      const image = images.get(texture.getName());
      if (!image) throw new Error(`${key}: unexpected texture '${texture.getName()}' on a collapsed level`);
      texture.setImage(image).setMimeType("image/png");
    }
    const asset = (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" })).asset;
    levels.push({ variant: FITTED_LOD_VARIANTS[levels.length]!, level: FITTED_LOD_LEVELS[levels.length]!, asset, document });
  }
  const { chain, problems } = await measuredChain({ keyPrefix: key, materials: [], detail: () => { throw new Error("unused"); }, lodChain: FENCE_LOD_CHAIN }, root, key, levels, "solid");
  return { levels, lods: lodsOf(chain), problems };
}
