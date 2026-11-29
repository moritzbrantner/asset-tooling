// The Ranger figures' sources as the builds fitted to them import them: the Ranger figure and generic body build
// (scripts/build-ranger-character.ts) and the Ranger clothing kit (scripts/build-ranger-clothing.ts, #846). A kit reads
// them here, not through the Ranger build, so a Ranger clip or outfit change does not rebuild it (#517).
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { NodeIO } from "@gltf-transform/core";
import { prune } from "@gltf-transform/functions";
import { createArmorAssetSpec, readArmorRecipeSource, type ArmorKit, type ArmorOutput } from "../src/armor-recipes.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { canonicalJson } from "../src/canonical.js";
import { createAssetCatalog } from "../src/catalog.js";
import { importAssetCatalogStorageSource } from "../src/catalog-storage.js";
import { withoutTextures } from "../src/gltf-without-textures.js";
import { sha256Bytes } from "../src/hash.js";
import { generateAsset } from "../src/index.js";
import { bindToRest, splitBodyRegions } from "../src/humanoid-body-regions.js";
import { RANGER_FEMALE_PROPORTIONS, followHead, reproportionDocument, type RestChange } from "../src/humanoid-proportions.js";
import type { AssetOperationResult, AssetRef } from "../src/operations.js";
import { RANGER_HEAD_RECIPE, type RangerFigure } from "../src/ranger-figure.js";
import { cachedImport } from "./cached-operations.ts";

type Json = Record<string, any>;
const REPOSITORY_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const POLICY = { allowedValidatorWarnings: ["NODE_SKINNED_MESH_NON_ROOT", "MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"] };

function single(result: AssetOperationResult, port = "output"): AssetRef {
  const output = result.outputs[port];
  if (!output || Array.isArray(output)) throw new Error(`operation output '${port}' is missing`);
  return output;
}
const readJson = async (file: string): Promise<Json> => JSON.parse(await readFile(path.join(REPOSITORY_ROOT, file), "utf8"));

/**
 * Imports a figure's catalogued sources into the object store at `root` (scene.import.gltf@2): `importGltf` resolves a
 * glTF member and its buffer and images (or `overrides` by URI). The woman's sources take her rest proportions as they
 * are imported (#561), so everything fitted or retargeted on them follows; `restChange` is that change, once a rig is in.
 */
export async function rangerSourceImporter(root: string, figure: RangerFigure) {
  const providers = await readJson("catalog/providers.json");
  const sources = await readJson("catalog/sources.json");
  const storage = await readJson("catalog/storage.json");
  const rawSources: Json[] = sources.sources;
  const catalog = createAssetCatalog({ providers: providers.providers, sources: sources.sources });
  const memberId = ({ archive, path: memberPath }: { archive: string; path: string }) => {
    const matches = rawSources.filter((source) => source.archiveMember?.archive === archive && source.archiveMember?.path === memberPath);
    if (matches.length !== 1) throw new Error(`'${memberPath}' must be registered exactly once`);
    return matches[0]!.id as string;
  };
  // Adjacent basename, or the one member whose metadata.substitutesFor names the URI (docs/humanoid-sources.md).
  const resourceId = (archive: string, gltfId: string, uri: string) => {
    const substitutes = rawSources.filter((source) => source.metadata?.substitutesFor?.some((entry: Json) => entry.member === gltfId && entry.uri === uri));
    if (substitutes.length === 1) return substitutes[0]!.id as string;
    const matches = rawSources.filter((source) => source.archiveMember?.archive === archive && path.posix.basename(source.archiveMember.path) === uri);
    if (matches.length !== 1) throw new Error(`URI '${uri}' must resolve to exactly one member`);
    return matches[0]!.id as string;
  };
  const member = async (sourceId: string) =>
    (await importAssetCatalogStorageSource({ catalog, storage, sourceId, storageRoot: REPOSITORY_ROOT, objectStoreRoot: root })).asset as AssetRef;
  let restChange: RestChange | undefined;
  const importGltf = async (entry: { archive: string; path: string }, overrides: Record<string, AssetRef> = {}) => {
    const gltfId = memberId(entry);
    const source = await member(gltfId);
    const json = JSON.parse((await resolveAssetObject(root, source)).toString("utf8"));
    const uris: string[] = [...(json.buffers ?? []), ...(json.images ?? [])].map((item: Json) => item.uri);
    const resources: AssetRef[] = [];
    for (const uri of uris) resources.push(overrides[uri] ?? await member(resourceId(entry.archive, gltfId, uri)));
    const imported = single(await cachedImport(root, { inputs: { source, resources }, parameters: { resourceUris: uris, policy: POLICY } }));
    if (figure !== "female") return imported;
    // #561: the woman's proportions go in here, so the rig, the clips retargeted onto it and the fitted garments all follow.
    const io = new NodeIO();
    const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, imported)));
    if (document.getRoot().listSkins().length) restChange = reproportionDocument(document, RANGER_FEMALE_PROPORTIONS);
    else followHead(document, restChange ?? (() => { throw new Error("import the rig before a head-mounted piece"); })(), RANGER_FEMALE_PROPORTIONS);
    return (await storeAssetObject(root, { bytes: Buffer.from(await io.writeBinary(document)), kind: imported.kind, mediaType: imported.mediaType, metadata: imported.metadata })).asset;
  };
  return { memberId, resourceId, member, importGltf, restChange: () => restChange };
}

/**
 * #846: the generic body's region part: the imported UBC body less the Ranger's head subset (`RANGER_HEAD_RECIPE`, with
 * the figure's `headMeshes`), split into `body.<region>` nodes (src/humanoid-body-regions.ts), and bound to `rig`'s rest
 * pose (the Ranger outfit's skeleton). The man's UBC body rests 2.4 cm wider at the hips and 2 cm at the shoulders than the
 * Ranger's rig; binding it there moves his limbs onto the rig the clips, sockets and clothing use, so his wrists meet the
 * sleeves. The woman's two rigs rest alike, so her body does not move.
 */
export async function bodyRegionsAsset(root: string, source: AssetRef, headMeshes: readonly string[], rig: AssetRef) {
  const io = new NodeIO();
  const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, source)));
  splitBodyRegions(document, { headJoints: RANGER_HEAD_RECIPE.keepJoints, headMeshes, minWeight: RANGER_HEAD_RECIPE.minWeight });
  const rigDocument = await io.readBinary(new Uint8Array(await resolveAssetObject(root, rig)));
  const rest = new Map(rigDocument.getRoot().listSkins().flatMap((skin) => skin.listJoints()).map((joint) => [joint.getName(), [...joint.getWorldMatrix()]]));
  const moved = bindToRest(document, rest);
  await document.transform(prune({ keepLeaves: true }));
  return (await storeAssetObject(root, { bytes: Buffer.from(await io.writeBinary(document)), kind: source.kind, mediaType: source.mediaType,
    metadata: { operation: "humanoid-body-regions-v1", source: source.sha256, rig: rig.sha256, largestMoveMeters: Math.round(moved * 1e5) / 1e5 } })).asset;
}

/**
 * Fit one armour kit's plates or cloth to the base character `target` (adapters/blender/armor.py) and import the GLB.
 * `workspace` names the folder under `<root>/armor` the recipe runs in (default `<kit>-<output>`).
 */
export async function buildArmor(root: string, kit: ArmorKit, output: ArmorOutput, target: AssetRef, workspaceName = `${kit}-${output}`) {
  const source = await readArmorRecipeSource();
  const workspace = path.join(root, "armor", workspaceName);
  await mkdir(workspace, { recursive: true });
  await writeFile(path.join(workspace, "armor.py"), source.bytes);
  // The recipe fits to the target's geometry and exports only its own pieces and materials: no target textures (#516).
  const targetBytes = await withoutTextures(new Uint8Array(await resolveAssetObject(root, target)));
  await writeFile(path.join(workspace, "target.glb"), targetBytes);
  const spec = createArmorAssetSpec({ assetId: `armor.${kit}.${output}`, parameters: { schemaVersion: 1, kit, output },
    scriptSha256: source.sha256, targetSha256: sha256Bytes(targetBytes), blenderVersion: source.blenderVersion });
  const specPath = path.join(workspace, "asset.json");
  await writeFile(specPath, `${canonicalJson(spec)}\n`);
  const generated = await generateAsset(specPath);
  const glb = (await storeAssetObject(root, { bytes: await readFile(path.join(workspace, "armor.glb")), kind: "mesh", mediaType: "model/gltf-binary" })).asset;
  return { glb: single(await cachedImport(root, { inputs: { source: glb }, parameters: { policy: POLICY } })),
    observations: (generated.receipt.observations as Json).script as Json };
}

/** `composed` without the nodes of the named meshes (the outfit whose skeleton the generic body borrows, #846). */
export async function withoutMeshes(root: string, composed: AssetRef, meshes: readonly string[]) {
  const io = new NodeIO();
  const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, composed)));
  for (const node of document.getRoot().listNodes()) if (meshes.includes(node.getMesh()?.getName() ?? "")) node.dispose();
  await document.transform(prune({ keepLeaves: true }));
  return (await storeAssetObject(root, { bytes: Buffer.from(await io.writeBinary(document)), kind: composed.kind, mediaType: composed.mediaType,
    metadata: { operation: "humanoid-body-on-rig-v1", source: composed.sha256, without: [...meshes] } })).asset;
}
