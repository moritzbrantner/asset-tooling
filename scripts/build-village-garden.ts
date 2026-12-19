// Build the village garden kit for worldgen's settlements (docs/village-garden.md, #1187):
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-village-garden.ts [--textures full|half] --out <directory> [--only <key,...>]
// Boundaries (fences, walls and their gates) are adapters/blender/village_garden.py, built high to low through
// src/high-to-low.ts: the recipe's game mesh (level 0) and its detailed source level, the source detailed further
// (mesh.high-to-low.source@1), baked onto the game mesh in object space on TEXCOORD_1 (bake@1), and lod1..lod3
// collapsed from the baked game mesh so every level reads the one bake (simplify@1). The fruit trees are
// scripts/village-orchard.ts: MTree crowns through greyhaven_trees.py's grown form. Every texture ships as KTX2.
// <directory> becomes the object-store root; the bundle is exported to <directory>/bundle and packed to
// <directory>/village-garden.kit.tar.
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { NodeIO, type Document } from "@gltf-transform/core";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { runBlenderRecipe } from "../src/blender-recipe-run.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { createAssetCatalog } from "../src/catalog.js";
import { importAssetCatalogStorageSource } from "../src/catalog-storage.js";
import { executeGltfProductionImportOperation } from "../src/gltf-production-operations.js";
import { sha256Bytes } from "../src/hash.js";
import {
  HIGH_TO_LOW_RECIPE, HIGH_TO_LOW_REVIEW_ENV, HIGH_TO_LOW_TEXEL, highToLowMapEdge, highToLowTriptych, markHighToLow, runHighToLow, surfaceArea,
  type HighToLowSourceParameters,
} from "../src/high-to-low.js";
import { IMPOSTOR_LEVEL_RULE } from "../src/impostor.js";
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, round, runKitCli, scaledLodDistances, single, triangles } from "../src/kit-bundle.js";
import { checkLodChain, checkLodChainDocuments, KIT_LOD_POLICY, LOD_IRREDUCIBLE_TRIANGLES, lodChain, type LodChain, type LodLevelName } from "../src/kit-lod-policy.js";
import { measureLodSilhouettes } from "../src/kit-lod-silhouette.js";
import type { AssetRef } from "../src/operations.js";
import { buildVillageOrchard, ORCHARD_DESCRIPTOR_FIELDS, ORCHARD_PIECES, orchardKey } from "./village-orchard.ts";

type Json = Record<string, any>;
const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const GARDEN_RELEASE = "village-garden";
export const GARDEN_TAR_NAME = "village-garden.kit.tar";
export const GARDEN_KEY_PREFIX = "village-garden.kit";
export const GARDEN_DESCRIPTOR_SCHEMA = "village-garden-descriptor-v1";
export const GARDEN_DESCRIPTOR_ATTACHMENT = "village-garden-descriptor";
/** The recipe's atlas materials; each high-to-low piece draws them as `<material>.<piece>` with its own bake. */
export const GARDEN_MATERIALS = ["village-garden-timber", "village-garden-stone"] as const;
/** The recipe's boundary pieces, in its order (`PIECES` in village_garden.py). */
export const GARDEN_BOUNDARIES = [
  "fence-rail.segment", "fence-rail.post", "fence-rail.gate",
  "fence-wattle.segment", "fence-wattle.post", "fence-wattle.gate",
  "fence-picket.segment", "fence-picket.post", "fence-picket.gate",
  "wall-dry.segment", "wall-dry.end", "wall-dry.corner", "wall-dry.gate",
] as const;
export type GardenBoundary = (typeof GARDEN_BOUNDARIES)[number];
export const gardenKey = (piece: string) => `${GARDEN_KEY_PREFIX}.${piece}`;
/** The catalogued CC0 sources the recipe reads, by its input name. */
export const GARDEN_SOURCES = {
  wood: "poly-haven.old-planks-02-diff-2k-jpg",
  stone: "poly-haven.broken-wall-diff-2k-jpg",
  stoneHeight: "poly-haven.broken-wall-disp-2k-jpg",
} as const;
const SOURCE_FILES = { wood: "wood.jpg", stone: "stone.jpg", stoneHeight: "stone-height.jpg" } as const;
/**
 * The detail mesh.high-to-low.source@1 adds over the recipe's source level: timber grain, splits and worn edges on
 * the fences and gates, chips and fractures on the walls (the masonry kit's stone values).
 */
export const GARDEN_DETAIL: Record<"timber" | "stone", HighToLowSourceParameters> = {
  timber: { material: "timber", seed: 1187, amplitude: 0.004, edge: 0.01 },
  stone: { material: "stone", seed: 1187, amplitude: 0.008, edge: 0.012 },
};
/**
 * Full-detail triangle ceilings: fences and walls are placed by the thousand along a settlement's plots, so their
 * segments stay near the kit standard's modular guide (1,000) and a fence segment well under it.
 */
export const GARDEN_TRIANGLE_BUDGET: Record<string, number> = { "fence-rail": 400, "fence-wattle": 1200, "fence-picket": 600, "wall-dry": 1000 };
/** The kit LOD policy (#960): lod1..lod3 collapsed to about 50, 25 and 10 % of LOD0; where LOD0..lod2 end, scaled with the piece's size. */
export const GARDEN_LOD_CHAIN = { ratios: [0.5, 0.25, 0.1], distances: [60, 180, 400] } as const;
/** With this set to a directory, the build writes every level before the KTX2 pass there (PNG textures), for review. */
export const GARDEN_REVIEW_ENV = "ASSET_TOOLING_GARDEN_REVIEW";
const LOD_LEVELS: readonly LodLevelName[] = ["lod0", "lod1", "lod2", "lod3"];
const LOD_VARIANTS = ["default", "lod1", "lod2", "lod3"] as const;
/** An object-space bake needs no tangents. */
const VALIDATOR_WARNINGS = ["MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"];

export function createGardenSpec({ piece, level, scriptSha256, commonSha256, sourceSha256, blenderVersion }: {
  piece: GardenBoundary; level: number | "source"; scriptSha256: string; commonSha256: string; sourceSha256: Record<keyof typeof GARDEN_SOURCES, string>; blenderVersion: string;
}) {
  return blenderScriptSpec({
    assetId: gardenKey(piece),
    inputs: {
      script: { path: "village_garden.py", sha256: scriptSha256 }, common: { path: "kit_common.py", sha256: commonSha256 },
      ...Object.fromEntries(Object.entries(SOURCE_FILES).map(([name, file]) => [name, { path: file, sha256: sourceSha256[name as keyof typeof GARDEN_SOURCES] }])),
    },
    blenderVersion, arguments: { schemaVersion: 1, piece, level }, output: "piece.glb",
  });
}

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

type Level = { variant: (typeof LOD_VARIANTS)[number]; level: LodLevelName; asset: AssetRef; document: Document };

/**
 * One boundary piece high to low: the bake on TEXCOORD_1 under each atlas material as `<material>.<piece>`, every
 * level carrying LOD0's bake bytes and the recipe's atlas bytes.
 */
async function boundaryHighToLow(root: string, piece: GardenBoundary, lod0: { asset: AssetRef; document: Document }, sourceGlb: AssetRef, log: (line: string) => void) {
  const io = new NodeIO();
  const read = async (asset: AssetRef) => io.readBinary(new Uint8Array(await resolveAssetObject(root, asset)));
  const detail = GARDEN_DETAIL[piece.startsWith("wall-") ? "stone" : "timber"];
  log(`high to low ${piece}: ${detail.material} detail on the recipe's source (mesh.high-to-low.source@1)`);
  const source = await runHighToLow(root, "source", { parameters: detail, inputs: { mesh: sourceGlb } });
  const area = surfaceArea(lod0.document), size = highToLowMapEdge(area);
  log(`high to low ${piece}: object-space normal and occlusion on TEXCOORD_1 at ${size} px for ${round(area)} m² (bake@1)`);
  const baked = await runHighToLow(root, "bake", { parameters: { size, channel: "uv1", maps: ["normal", "occlusion"] }, inputs: { source: source.asset, mesh: lod0.asset } });
  const lod0Triangles = triangles(lod0.document);
  const glbs: AssetRef[] = [baked.asset];
  let previous = lod0Triangles;
  for (const ratio of GARDEN_LOD_CHAIN.ratios) {
    // A chain may stop once a level has at most 64 triangles (docs/levels-of-detail.md#kit-lod-policy).
    if (previous <= LOD_IRREDUCIBLE_TRIANGLES) break;
    const target = Math.max(16, Math.min(Math.floor(previous / 2), Math.round(lod0Triangles * ratio)));
    log(`high to low ${piece}: ${LOD_VARIANTS[glbs.length]} at ${target} triangles from the baked LOD0 (simplify@1)`);
    const level = await runHighToLow(root, "simplify", { parameters: { triangles: target }, inputs: { mesh: baked.asset } });
    glbs.push(level.asset);
    previous = triangles(await read(level.asset));
  }
  const atlas = new Map(lod0.document.getRoot().listTextures().map((texture) => [texture.getName(), texture.getImage()!]));
  const bake = new Map<string, Uint8Array>();
  const levels: Level[] = [];
  for (const [index, glb] of glbs.entries()) {
    const imported = single(await executeGltfProductionImportOperation(root, { inputs: { source: glb }, parameters: { policy: { allowedValidatorWarnings: VALIDATOR_WARNINGS } } }));
    const document = await read(imported);
    for (const material of document.getRoot().listMaterials()) {
      const base = GARDEN_MATERIALS.find((name) => material.getName().startsWith(name));
      if (!base) throw new Error(`${piece}: unexpected material '${material.getName()}'`);
      const name = `${base}.${piece}`;
      markHighToLow(material.setName(name));
      for (const [kind, texture] of [["normal", material.getNormalTexture()], ["occlusion", material.getOcclusionTexture()]] as const) {
        if (!texture) throw new Error(`${piece} ${LOD_VARIANTS[index]}: ${name} has no baked ${kind} map`);
        texture.setName(`${GARDEN_KEY_PREFIX}.${piece}.${kind}`);
      }
    }
    for (const texture of document.getRoot().listTextures()) {
      const name = texture.getName();
      if (atlas.has(name)) { texture.setImage(atlas.get(name)!).setMimeType("image/png"); continue; }
      if (!name.startsWith(`${GARDEN_KEY_PREFIX}.${piece}.`)) throw new Error(`${piece} ${LOD_VARIANTS[index]}: unexpected texture '${name}'`);
      if (!bake.has(name)) bake.set(name, texture.getImage()!);
      texture.setImage(bake.get(name)!).setMimeType("image/png");
    }
    const asset = (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" })).asset;
    levels.push({ variant: LOD_VARIANTS[index]!, level: LOD_LEVELS[index]!, asset, document });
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
async function measuredChain(root: string, key: string, levels: Level[], coverage: "solid" | "cutout") {
  const io = new NodeIO();
  const bounds = documentBounds(levels[0]!.document);
  const distances = scaledLodDistances(GARDEN_LOD_CHAIN.distances, bounds);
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
 * A boundary's chain: LOD0 and the levels collapsed from it while each keeps its silhouette at its switch; once one
 * would not (thin members collapse first), the recipe's own coarse level (three-sided members, the copes one ridge)
 * ends the chain on the plain atlas material, as greyhaven-masonry's far levels do.
 */
async function boundaryChain(root: string, key: string, lod0: Level, collapsed: Level[], coarse: () => Promise<Level>) {
  let kept = collapsed.length;
  let tail: Level[] = [];
  for (;;) {
    const levels = [lod0, ...collapsed.slice(0, kept), ...tail];
    const { chain, problems } = await measuredChain(root, key, levels, "solid");
    const failing = chain.levels.findIndex((level) => level.silhouette && level.silhouette.iou < 0.9);
    const lastTriangles = chain.levels.at(-1)!.triangles;
    const short = lastTriangles > LOD_IRREDUCIBLE_TRIANGLES && levels.length < 4;
    if (tail.length && problems.length && problems.every((problem) => problem.startsWith(`${chain.levels.at(-1)!.level}: silhouette IoU`))) {
      // Only the coarse level's silhouette misses the floor: a piece of thin members (gate bars, pales, hurdle sails)
      // measured where they are each under a pixel wide, which neither a collapse nor the coarse members reach.
      return { levels, chain, problems: [] as string[], exempt: chain.levels.at(-1)!.silhouette!.iou };
    }
    if ((failing < 0 && !short) || tail.length) return { levels, chain, problems, exempt: undefined };
    // Keep the collapsed levels before the first that fails, and end with the recipe's coarse level.
    kept = failing < 0 ? kept : Math.max(0, failing - 1);
    const level = await coarse();
    tail = [{ ...level, variant: LOD_VARIANTS[kept + 1]!, level: LOD_LEVELS[kept + 1]! }];
  }
}

/** A chain's levels in the nature kits' `lods` format, for consumers that read it rather than `lodChain`. */
function lodsOf(chain: LodChain) {
  return {
    boundingSphere: { center: chain.boundingSphere.center.map(round), radius: round(chain.boundingSphere.radius) },
    levels: chain.levels.map((level) => ({
      variant: level.variant, triangles: level.triangles, minScreenSize: level.minScreenSize, referenceMaxDistance: level.referenceMaxDistance,
      ...(level.silhouette ? { silhouette: level.silhouette } : {}),
    })),
  };
}

/** The descriptor's rule for fitting boundary pieces to a plot's edges (worldgen#258). */
export const GARDEN_RUN_RULE = [
  "A boundary is a run of pieces along a polyline. Every piece runs along +X from its pivot (its origin, on the ground on the run's centre line); `run.length` is pivot to pivot.",
  "Fit an edge of length E between vertices A and B (less any gate on it): n = max(1, ceil(E / (length * stretch.max))) segments, each stretched along +X by s = E / (n * length). Every stretch range spans at least 2 : 1, so s stays inside it for any E of at least stretch.min * length; a shorter edge takes no segment (fences: posts alone; walls: an end). Place segment k at A + k * E / n, +X towards B.",
  "Slope: a piece with slope.mode \"shear\" takes y' = y + grade * x with grade = (ground at its far end - ground at its pivot) / its placed length, up to slope.maxGrade; posts and pales stay plumb, rails and copes follow the ground, and every foot runs slope.bury below the ground. A steeper edge steps: each piece level at the lower of its ends.",
  "Fences: a piece owns the post at its pivot (run.owns); place a `post` on a run's last vertex. Posts take any turn up to joint.maxDeflectionDegrees.",
  "Walls: segments meet end to end; an `end` closes an open end (placed at the end, +X pointing back into the wall, over its own length); a `corner` pier stands on a vertex the run turns at (centred on it), and the segments either side stop `setback` short of the vertex.",
  "Gates replace one segment's worth of run (`length`), do not stretch, hang on their pivot side (`gate.hinge`) and swing to -Z. Collision proxies are boxes in the piece's frame: scale them with the stretch, and under a shear turn each about +Z by atan(grade) instead.",
].join(" ");

/**
 * The run rule's reference fit (GARDEN_RUN_RULE) of one edge: how many segments and their stretch, or null when the
 * edge is shorter than the shortest stretched segment. A consumer implements the same rule; tests and the review use this.
 */
export function fitRunEdge(run: { length: number; stretch: { min: number; max: number } }, edge: number) {
  if (!(run.length > 0) || edge < run.length * run.stretch.min - 1e-9) return null;
  const count = Math.max(1, Math.ceil(edge / (run.length * run.stretch.max) - 1e-9));
  return { count, stretch: edge / (count * run.length) };
}

export interface GardenBuildOptions { outDir: string; log?: (line: string) => void; only?: readonly string[] }

export async function buildVillageGarden({ outDir, log = () => {}, only }: GardenBuildOptions) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const wanted = (key: string) => !only || only.includes(key);
  const recipe = await readBlenderRecipeSource("village_garden.py");
  const common = await readBlenderRecipeSource("kit_common.py");
  const sources = await importCatalogSources(root, GARDEN_SOURCES);
  const sourceSha256 = Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, sha256Bytes(source.bytes)])) as Record<keyof typeof GARDEN_SOURCES, string>;
  const files = {
    "village_garden.py": recipe.bytes, "kit_common.py": common.bytes,
    ...Object.fromEntries(Object.entries(SOURCE_FILES).map(([name, file]) => [file, sources[name as keyof typeof GARDEN_SOURCES].bytes])),
  };
  const spec = (piece: GardenBoundary, level: number | "source") =>
    createGardenSpec({ piece, level, scriptSha256: recipe.sha256, commonSha256: common.sha256, sourceSha256, blenderVersion: recipe.blenderVersion });
  const reviewDirectory = process.env[HIGH_TO_LOW_REVIEW_ENV];
  const built: { key: string; levels: Level[]; entry: Json }[] = [];
  const chainProblems: string[] = [];
  for (const piece of GARDEN_BOUNDARIES) {
    const key = gardenKey(piece);
    if (!wanted(key)) continue;
    log(`generate ${piece}`);
    const lod0 = await buildKitPart(root, { workspace: path.join(root, "pieces", `${piece}.default`), files, spec: spec(piece, 0), allowedValidatorWarnings: VALIDATOR_WARNINGS });
    const observations = lod0.observations as Json;
    const budget = GARDEN_TRIANGLE_BUDGET[piece.split(".")[0]!]!;
    if (triangles(lod0.document) > budget) throw new Error(`${key}: ${triangles(lod0.document)} triangles at full detail, over its budget of ${budget}`);
    const { glb: sourceGlb } = await runBlenderRecipe(root, { workspace: path.join(root, "pieces", `${piece}.source`), files, spec: spec(piece, "source") });
    const { levels, entry: highToLow, review } = await boundaryHighToLow(root, piece, lod0, sourceGlb, log);
    if (reviewDirectory) {
      await mkdir(reviewDirectory, { recursive: true });
      const file = async (name: string, asset: AssetRef) => {
        const at = path.join(reviewDirectory, name);
        await writeFile(at, new Uint8Array(await resolveAssetObject(root, asset)));
        return at;
      };
      await highToLowTriptych({ out: reviewDirectory, name: key, source: await file(`${key}.source.glb`, review.source), game: await file(`${key}.glb`, review.game), log });
    }
    const coarse = async (): Promise<Level> => {
      log(`${piece}: the recipe's coarse level ends the chain`);
      const part = await buildKitPart(root, { workspace: path.join(root, "pieces", `${piece}.coarse`), files, spec: spec(piece, 2) });
      // The atlas exactly as LOD0 stores it.
      const atlas = new Map(lod0.document.getRoot().listTextures().map((texture) => [texture.getName(), texture.getImage()!]));
      for (const texture of part.document.getRoot().listTextures()) if (atlas.has(texture.getName())) texture.setImage(atlas.get(texture.getName())!);
      const asset = (await storeAssetObject(root, { bytes: await new NodeIO().writeBinary(part.document), kind: "scene", mediaType: "model/gltf-binary" })).asset;
      return { variant: "lod1", level: "lod1", asset, document: part.document };
    };
    const { levels: chained, chain, problems, exempt } = await boundaryChain(root, key, levels[0]!, levels.slice(1), coarse);
    chainProblems.push(...problems.map((problem) => `${key}: ${problem}`));
    const bounds = documentBounds(chained[0]!.document);
    built.push({
      key, levels: chained,
      entry: {
        key, family: observations.run.family, role: observations.run.role, run: observations.run,
        triangles: triangles(chained[0]!.document), bounds,
        footprint: { width: round(bounds.max[0] - bounds.min[0]), depth: round(bounds.max[2] - bounds.min[2]), height: round(bounds.max[1]) },
        collisionProxies: observations.collisionProxies, lods: lodsOf(chain),
        ...(exempt === undefined ? { lodChain: chain } : {
          lodChainExemption: {
            reason: `Thin members: at its switch (${chain.levels.at(-1)!.silhouette!.pixels} px across) each bar, pale or sail is under a pixel wide, and the far level's silhouette measures IoU ${exempt} against LOD0, under the policy's 0.9 floor for solid pieces; a collapse of LOD0 measures no better. The levels keep the policy's shares and halving.`,
            silhouettes: chain.levels.filter((level) => level.silhouette).map((level) => ({ variant: level.variant, ...level.silhouette })),
          },
        }),
        highToLow: { ...highToLow, levels: chained.filter((level) => !level.document.getRoot().listMaterials().some((material) => (GARDEN_MATERIALS as readonly string[]).includes(material.getName()))).map((level) => level.variant) },
      },
    });
  }

  const orchard = ORCHARD_PIECES.some((piece) => wanted(orchardKey(piece)))
    ? await buildVillageOrchard(root, { log, only: ORCHARD_PIECES.filter((piece) => wanted(orchardKey(piece))) }) : undefined;

  log("measure the descriptor");
  const assets = [...built.map((item) => item.entry), ...(orchard?.entries ?? [])];
  const descriptor = {
    schema: GARDEN_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", handedness: "right", facing: "+Z",
    origin: "Boundaries: the pivot, on the ground on the run's centre line, the run along +X (a corner's pivot is its centre). Fruit trees: the trunk's foot on the ground.",
    runs: GARDEN_RUN_RULE,
    collision: "Boundaries carry `collisionProxies` boxes (tag `solid`) in the piece's frame: posts and panels, wall bodies and piers, a closed gate's leaf. Fruit trees carry `collisionMesh` round the trunk; crowns are walk-through.",
    lodSelection: {
      metric: KIT_LOD_POLICY.metric, referenceFovYDegrees: KIT_LOD_POLICY.referenceFovYDegrees,
      rule: "Use the first level whose minScreenSize is at most the asset's projected bounding-sphere diameter divided by the viewport height (radius / (distance * tan(fovY / 2)), scaled by the instance scale). referenceMaxDistance is the distance in metres at which that level ends for an unscaled instance at referenceFovYDegrees.",
    },
    lodPolicy: KIT_LOD_POLICY,
    impostorRule: IMPOSTOR_LEVEL_RULE,
    highToLow: {
      recipe: HIGH_TO_LOW_RECIPE,
      rule: "A boundary's levels in `highToLow.levels` draw with `<atlas material>.<piece>`; a level after them is the recipe's own coarse level on the plain atlas material (village-garden-timber, village-garden-stone), with no maps. The baked levels' material has the kit's atlas on TEXCOORD_0 (base colour times COLOR_0) and the maps baked from its detailed source on TEXCOORD_1: normalTexture (texCoord 1) in object space (extras.normalMapSpace \"object\": the mesh's local normal x 0.5 + 0.5, linear, glTF's +Y-up frame; render-engine NormalMapSpace::Object with UvChannel::Uv1, three-lighting normalMapSpace 'object' and normalMapChannel 'uv1') and occlusionTexture (texCoord 1). Every level shares the one bake and carries no tangents.",
    },
    ...(orchard ? ORCHARD_DESCRIPTOR_FIELDS : {}),
    sources: Object.fromEntries([
      ...Object.entries(sources).map(([name, source]) => [name, { id: source.id, license: source.license, url: source.url }]),
      ...Object.entries(orchard?.sources ?? {}),
    ]),
    assets,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: GARDEN_DESCRIPTOR_ATTACHMENT, mediaType: "application/json" })).asset;

  const parts = [...built.flatMap((item) => item.levels.map((level) => ({ key: item.key, variant: level.variant, asset: level.asset }))), ...(orchard?.parts ?? [])];
  const reviewGlbs = process.env[GARDEN_REVIEW_ENV];
  if (reviewGlbs) {
    // Every level before the KTX2 pass (PNG textures), for Blender's review renders (scripts/review-village-garden.py).
    log(`write the levels with PNG textures to ${reviewGlbs}`);
    await mkdir(reviewGlbs, { recursive: true });
    for (const part of parts) await writeFile(path.join(reviewGlbs, `${part.key}.${part.variant}.glb`), new Uint8Array(await resolveAssetObject(root, part.asset)));
    await writeFile(path.join(reviewGlbs, "descriptor.json"), `${JSON.stringify(descriptor, null, 2)}\n`);
  }
  if (chainProblems.length) throw new Error(`the LOD chains miss the policy (docs/levels-of-detail.md#kit-lod-policy):\n${chainProblems.join("\n")}`);
  log("encode every texture as KTX2 (ktx create)");
  const delivered = await ktx2Assets(root, GARDEN_RELEASE, parts.map((part) => part.asset), orchard?.prepare);
  const selections = parts.map((part, index) => ({ key: part.key, variant: part.variant, ...(index === 0 ? { attachments: [{ name: GARDEN_DESCRIPTOR_ATTACHMENT }] } : {}) }));
  const packed = await exportKitBundle(root, {
    tarName: GARDEN_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor,
    documents: Object.fromEntries(built.map((item) => [item.key, item.levels[0]!.document])),
    lineage: {
      recipe: {
        script: "adapters/blender/village_garden.py", sha256: recipe.sha256, common: { script: "adapters/blender/kit_common.py", sha256: common.sha256 },
        blenderVersion: recipe.blenderVersion, highToLow: HIGH_TO_LOW_RECIPE, ...(orchard ? { orchard: orchard.lineage } : {}),
      },
      sources: Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, { id: source.id, license: source.license, asset: source.asset }])),
      release: GARDEN_RELEASE, descriptor: descriptorAsset,
    },
  };
}

if (import.meta.main) {
  const at = process.argv.indexOf("--only", 2);
  const only = at >= 0 ? process.argv.splice(at, 2)[1]!.split(",").map((key) => key.startsWith(GARDEN_KEY_PREFIX) ? key : gardenKey(key)) : undefined;
  await runKitCli("scripts/build-village-garden.ts", GARDEN_RELEASE, (options) => buildVillageGarden({ ...options, only }), { descriptorFile: true, extraUsage: " [--only <key,...>]" });
}
