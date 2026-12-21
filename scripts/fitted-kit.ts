// The shared build steps of fitted kits: pieces a consumer fits along a run by rule (village-garden's boundaries,
// settlement-bridges' bays and abutments). Each piece is built high to low through src/high-to-low.ts (the recipe's game
// mesh and source level, the source detailed by mesh.high-to-low.source@1, baked onto the game mesh on TEXCOORD_1 by
// bake@1, lod1..lod3 collapsed from the baked LOD0 by simplify@1), its LOD chain measured against the kit LOD policy
// (#960) and, where a collapse would lose its silhouette, ended by the recipe's own coarse level. A kit gives its
// names, materials, detail and chain shares in a FittedKit; everything else is here.
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { NodeIO, type Document } from "@gltf-transform/core";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { createAssetCatalog } from "../src/catalog.js";
import { importAssetCatalogStorageSource } from "../src/catalog-storage.js";
import { executeGltfProductionImportOperation } from "../src/gltf-production-operations.js";
import { HIGH_TO_LOW_RECIPE, HIGH_TO_LOW_TEXEL, highToLowMapEdge, markHighToLow, runHighToLow, surfaceArea, type HighToLowSourceParameters } from "../src/high-to-low.js";
import { documentBounds, round, scaledLodDistances, single, triangles } from "../src/kit-bundle.js";
import { checkLodChain, checkLodChainDocuments, LOD_IRREDUCIBLE_TRIANGLES, lodChain, type LodChain, type LodLevelName } from "../src/kit-lod-policy.js";
import { measureLodSilhouettes } from "../src/kit-lod-silhouette.js";
import type { AssetRef } from "../src/operations.js";

type Json = Record<string, any>;
const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

export const FITTED_LOD_LEVELS: readonly LodLevelName[] = ["lod0", "lod1", "lod2", "lod3"];
export const FITTED_LOD_VARIANTS = ["default", "lod1", "lod2", "lod3"] as const;
/** An object-space bake needs no tangents. */
export const FITTED_VALIDATOR_WARNINGS = ["MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"];

/** What a fitted kit chooses; the steps below are the same for every kit. */
export interface FittedKit {
  /** The bundle key prefix, e.g. `village-garden.kit`; bake textures are named `<prefix>.<piece>.<map>`. */
  keyPrefix: string;
  /** The recipe's atlas materials; a high-to-low piece draws each as `<material>.<piece>` with its own bake. */
  materials: readonly string[];
  /** The detail mesh.high-to-low.source@1 adds over a piece's recipe source level. */
  detail: (piece: string) => HighToLowSourceParameters;
  /** lod1..lod3 shares of LOD0, and where LOD0..lod2 end (metres, scaled with the piece's size). */
  lodChain: { ratios: readonly number[]; distances: readonly number[] };
}

export type FittedLevel = { variant: (typeof FITTED_LOD_VARIANTS)[number]; level: LodLevelName; asset: AssetRef; document: Document };

/** The catalogued sources, imported into the object store under `root` (hydrated LFS required). */
export async function importCatalogSources<K extends string>(root: string, ids: Record<K, string>) {
  const read = async (file: string) => JSON.parse(await readFile(path.join(ROOT, file), "utf8"));
  const [sources, providers, storage] = await Promise.all([read("catalog/sources.json"), read("catalog/providers.json"), read("catalog/storage.json")]);
  const catalog = createAssetCatalog({ providers: providers.providers, sources: sources.sources });
  const entries = await Promise.all(Object.entries(ids).map(async ([name, sourceId]) => {
    const asset = (await importAssetCatalogStorageSource({ catalog, storage, sourceId: sourceId as string, storageRoot: ROOT, objectStoreRoot: root })).asset as AssetRef;
    const source = sources.sources.find((each: Json) => each.id === sourceId);
    return [name, { id: sourceId, asset, bytes: new Uint8Array(await resolveAssetObject(root, asset)), license: source.license.spdx, url: source.license.evidenceUrl }] as const;
  }));
  return Object.fromEntries(entries) as Record<K, { id: string; asset: AssetRef; bytes: Uint8Array; license: string; url: string }>;
}

/**
 * One piece high to low: the bake on TEXCOORD_1 under each atlas material as `<material>.<piece>`, every level carrying
 * LOD0's bake bytes and the recipe's atlas bytes.
 */
export async function fittedHighToLow(kit: FittedKit, root: string, piece: string, lod0: { asset: AssetRef; document: Document }, sourceGlb: AssetRef, log: (line: string) => void) {
  const io = new NodeIO();
  const read = async (asset: AssetRef) => io.readBinary(new Uint8Array(await resolveAssetObject(root, asset)));
  const detail = kit.detail(piece);
  log(`high to low ${piece}: ${detail.material} detail on the recipe's source (mesh.high-to-low.source@1)`);
  const source = await runHighToLow(root, "source", { parameters: detail, inputs: { mesh: sourceGlb } });
  const area = surfaceArea(lod0.document), size = highToLowMapEdge(area);
  log(`high to low ${piece}: object-space normal and occlusion on TEXCOORD_1 at ${size} px for ${round(area)} m² (bake@1)`);
  const baked = await runHighToLow(root, "bake", { parameters: { size, channel: "uv1", maps: ["normal", "occlusion"] }, inputs: { source: source.asset, mesh: lod0.asset } });
  const lod0Triangles = triangles(lod0.document);
  const glbs: AssetRef[] = [baked.asset];
  let previous = lod0Triangles;
  for (const ratio of kit.lodChain.ratios) {
    // A chain may stop once a level has at most 64 triangles (docs/levels-of-detail.md#kit-lod-policy).
    if (previous <= LOD_IRREDUCIBLE_TRIANGLES) break;
    const target = Math.max(16, Math.min(Math.floor(previous / 2), Math.round(lod0Triangles * ratio)));
    log(`high to low ${piece}: ${FITTED_LOD_VARIANTS[glbs.length]} at ${target} triangles from the baked LOD0 (simplify@1)`);
    const level = await runHighToLow(root, "simplify", { parameters: { triangles: target }, inputs: { mesh: baked.asset } });
    glbs.push(level.asset);
    previous = triangles(await read(level.asset));
  }
  const atlas = new Map(lod0.document.getRoot().listTextures().map((texture) => [texture.getName(), texture.getImage()!]));
  const bake = new Map<string, Uint8Array>();
  const levels: FittedLevel[] = [];
  for (const [index, glb] of glbs.entries()) {
    const imported = single(await executeGltfProductionImportOperation(root, { inputs: { source: glb }, parameters: { policy: { allowedValidatorWarnings: FITTED_VALIDATOR_WARNINGS } } }));
    const document = await read(imported);
    for (const material of document.getRoot().listMaterials()) {
      const base = kit.materials.find((name) => material.getName().startsWith(name));
      if (!base) throw new Error(`${piece}: unexpected material '${material.getName()}'`);
      const name = `${base}.${piece}`;
      markHighToLow(material.setName(name));
      for (const [kind, texture] of [["normal", material.getNormalTexture()], ["occlusion", material.getOcclusionTexture()]] as const) {
        if (!texture) throw new Error(`${piece} ${FITTED_LOD_VARIANTS[index]}: ${name} has no baked ${kind} map`);
        texture.setName(`${kit.keyPrefix}.${piece}.${kind}`);
      }
    }
    for (const texture of document.getRoot().listTextures()) {
      const name = texture.getName();
      if (atlas.has(name)) { texture.setImage(atlas.get(name)!).setMimeType("image/png"); continue; }
      if (!name.startsWith(`${kit.keyPrefix}.${piece}.`)) throw new Error(`${piece} ${FITTED_LOD_VARIANTS[index]}: unexpected texture '${name}'`);
      if (!bake.has(name)) bake.set(name, texture.getImage()!);
      texture.setImage(bake.get(name)!).setMimeType("image/png");
    }
    const asset = (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" })).asset;
    levels.push({ variant: FITTED_LOD_VARIANTS[index]!, level: FITTED_LOD_LEVELS[index]!, asset, document });
  }
  const entry = {
    recipe: HIGH_TO_LOW_RECIPE, materials: [...new Set(levels[0]!.document.getRoot().listMaterials().map((material) => material.getName()))],
    source: { triangles: (source.observations as { triangles: number }).triangles, ...detail },
    maps: {
      texCoord: 1, normalMapSpace: "object", normal: size, occlusion: size, areaM2: round(area),
      texelMetres: round(Math.sqrt(area / (baked.observations as { coverage: number }).coverage) / size), targetTexelMetres: round(HIGH_TO_LOW_TEXEL),
    },
  };
  return { levels, entry, review: { source: source.asset, game: baked.asset } };
}

/** A piece's LOD chain (#960), measured: each level's silhouette against LOD0 where it takes over. */
export async function measuredChain(kit: FittedKit, root: string, key: string, levels: FittedLevel[], coverage: "solid" | "cutout") {
  const io = new NodeIO();
  const bounds = documentBounds(levels[0]!.document);
  const distances = scaledLodDistances(kit.lodChain.distances, bounds);
  const unmeasured = lodChain({
    bounds, coverage,
    levels: levels.map((level, index) => ({
      level: level.level, variant: level.variant, triangles: triangles(level.document),
      distance: index === levels.length - 1 ? null : distances[index]!, ...(levels.length === 1 ? { tiers: ["high", "mid", "low"] as const } : {}),
    })) as Parameters<typeof lodChain>[0]["levels"],
  });
  if (levels.length === 1) return { chain: unmeasured, problems: [] as string[] };
  const glbs = Object.fromEntries(await Promise.all(levels.map(async (level) => [level.variant, new Uint8Array(await io.writeBinary(level.document))] as const)));
  const workspace = path.join(root, "pieces", `${key}.silhouette.${levels.map((level) => triangles(level.document)).join("-")}`);
  const measured = await measureLodSilhouettes(unmeasured, glbs, { workspace, assetId: key });
  const problems = [...checkLodChain(measured.chain, { impostor: "forbidden" }), ...checkLodChainDocuments(measured.chain, Object.fromEntries(levels.map((level) => [level.variant, level.document])))];
  return { chain: measured.chain, problems };
}

/**
 * A piece's chain: LOD0 and the levels collapsed from it while each keeps its silhouette at its switch; once one would
 * not (thin members collapse first), the recipe's own coarse level ends the chain on the plain atlas material.
 * `exempt` is the coarse level's IoU when only its silhouette misses the floor (members each under a pixel wide).
 */
export async function fittedChain(kit: FittedKit, root: string, key: string, lod0: FittedLevel, collapsed: FittedLevel[], coarse: () => Promise<FittedLevel>) {
  let kept = collapsed.length;
  let tail: FittedLevel[] = [];
  for (;;) {
    const levels = [lod0, ...collapsed.slice(0, kept), ...tail];
    const { chain, problems } = await measuredChain(kit, root, key, levels, "solid");
    const failing = chain.levels.findIndex((level) => level.silhouette && level.silhouette.iou < 0.9);
    const lastTriangles = chain.levels.at(-1)!.triangles;
    const short = lastTriangles > LOD_IRREDUCIBLE_TRIANGLES && levels.length < 4;
    if (tail.length && problems.length && problems.every((problem) => problem.startsWith(`${chain.levels.at(-1)!.level}: silhouette IoU`))) {
      // Only the coarse level's silhouette misses the floor: thin members measured where they are each under a pixel
      // wide, which neither a collapse nor the coarse members reach.
      return { levels, chain, problems: [] as string[], exempt: chain.levels.at(-1)!.silhouette!.iou };
    }
    if ((failing < 0 && !short) || tail.length) return { levels, chain, problems, exempt: undefined as number | undefined };
    // Keep the collapsed levels before the first that fails, and end with the recipe's coarse level.
    kept = failing < 0 ? kept : Math.max(0, failing - 1);
    const level = await coarse();
    tail = [{ ...level, variant: FITTED_LOD_VARIANTS[kept + 1]!, level: FITTED_LOD_LEVELS[kept + 1]! }];
  }
}

/** A chain's levels in the nature kits' `lods` format, for consumers that read it rather than `lodChain`. */
export function lodsOf(chain: LodChain) {
  return {
    boundingSphere: { center: chain.boundingSphere.center.map(round), radius: round(chain.boundingSphere.radius) },
    levels: chain.levels.map((level) => ({
      variant: level.variant, triangles: level.triangles, minScreenSize: level.minScreenSize, referenceMaxDistance: level.referenceMaxDistance,
      ...(level.silhouette ? { silhouette: level.silhouette } : {}),
    })),
  };
}

/**
 * The run rule's reference fit of one edge: how many stretched pieces and their stretch, or null when the edge is
 * shorter than the shortest stretched piece. A consumer implements the same rule; tests and reviews use this.
 */
export function fitRunEdge(run: { length: number; stretch: { min: number; max: number } }, edge: number) {
  if (!(run.length > 0) || edge < run.length * run.stretch.min - 1e-9) return null;
  const count = Math.max(1, Math.ceil(edge / (run.length * run.stretch.max) - 1e-9));
  return { count, stretch: edge / (count * run.length) };
}
