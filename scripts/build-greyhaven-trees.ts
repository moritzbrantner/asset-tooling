// Build the Greyhaven trees kit for mmorpg (docs/greyhaven-trees.md, #568):
//   ASSET_TOOLING_BLENDER=<blender 5.2.2> bun scripts/build-greyhaven-trees.ts [--textures full|half] --out <directory>
// Each individual of each piece (#987) and each level is one external.blender.script@1 run of
// adapters/blender/greyhaven_trees.py, imported through
// scene.import.gltf@2. The recipe grows every level from the same seeded skeleton in the same frame, so no placement
// step is needed. Every texture ships as KTX2. <directory> becomes the object-store root; the bundle is exported to
// <directory>/bundle and packed to <directory>/greyhaven-trees.kit.tar. No game places the kit yet.
//
// The species are data (#1042, docs/recipe-manifests.md): assets/recipes/greyhaven-trees.json, validated before any run.
// Each run declares its piece, resolved, as the input `species`, so its cache key covers that piece alone: rebuilt into
// the same <directory>, an edit to one species reruns that species' runs and reuses every other's. `bun
// scripts/recipe-params.ts greyhaven-trees` lists the parameters.
import path from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { createAssetCatalog } from "../src/catalog.js";
import { importAssetCatalogStorageSource } from "../src/catalog-storage.js";
import { generationCacheStatistics } from "../src/core.js";
import { sha256Bytes, sha256Text } from "../src/hash.js";
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, round, runKitCli, triangles, type KitPart } from "../src/kit-bundle.js";
import type { AssetRef } from "../src/operations.js";
import { RecipeManifestError, recipePieceInput, resolveRecipePiece, validateRecipeManifest, type RecipeManifest } from "../src/recipe-manifest.js";
import { NATURE_LOD_DISTANCES, NATURE_LOD_METRIC, NATURE_LOD_REFERENCE_FOV_Y } from "./build-greyhaven-nature.ts";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
export const TREE_PIECES = ["oak", "oak-young", "beech", "beech-young", "birch", "alder", "dead-oak", "sapling"] as const;
export type TreePiece = (typeof TREE_PIECES)[number];
/** Individuals per piece (#987, the recipe's INDIVIDUALS): the first keeps the piece's key, the others `<piece>-<n>`. */
export const TREE_INDIVIDUALS = 3;
export const TREE_INDIVIDUAL_NUMBERS = Array.from({ length: TREE_INDIVIDUALS }, (_unused, index) => index + 1);
export const TREE_VARIANTS = ["default", "lod1", "lod2"] as const;
export const TREES_KEY_PREFIX = "greyhaven-trees.kit";
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const TREES_RELEASE = "greyhaven-trees";
export const TREES_TAR_NAME = "greyhaven-trees.kit.tar";
export const TREES_MATERIALS = ["Greyhaven_Trees_Bark", "Greyhaven_Trees_Leaves"] as const;
export const TREES_DESCRIPTOR_SCHEMA = "greyhaven-trees-descriptor-v1";
export const TREES_DESCRIPTOR_ATTACHMENT = "greyhaven-trees-descriptor";
/** The catalogued CC0 Quaternius bark the furrowed bark cell is made from. */
export const TREES_BARK_SOURCE = "quaternius.stylized-nature-megakit-standard.bark-normaltree-png";
/** Its normal map, baked from the same sculpt: the furrowed cell's relief (#1023). */
export const TREES_BARK_NORMAL_SOURCE = "quaternius.stylized-nature-megakit-standard.bark-normaltree-normal-png";
/**
 * Full-detail triangle budget per piece (#1015). A grown crown is bark down to twigs plus a few thousand twig-cluster
 * cards with no opaque core behind them, so the big trees rise from 4.5k to about 8k triangles; each piece stays
 * within the kit standard's hero-object guide (about 9,000) and its individuals within their piece's budget. lod1
 * is about a quarter of full detail, close to the old trees' lod1, and lod2 is a hull.
 */
export const TREE_TRIANGLES: Record<TreePiece, number> = {
  oak: 9000, "oak-young": 4200, beech: 9000, "beech-young": 4200, birch: 6000, alder: 6500, "dead-oak": 1000, sapling: 800,
};
/**
 * Where LOD0 and lod1 end, in metres at the reference FOV: greyhaven-nature's tree distances (#534), as the issue asks,
 * the same for every piece. Both are past the kit standard's 60 m and 180 m floors.
 */
export const TREE_LOD_DISTANCES = NATURE_LOD_DISTANCES.tree;

export const treeKey = (piece: TreePiece, individual = 1) => `${TREES_KEY_PREFIX}.${piece}${individual === 1 ? "" : `-${individual}`}`;

/** The species (#1042): every piece's parameters and the family's settings, repository-relative. */
export const TREES_MANIFEST = "assets/recipes/greyhaven-trees.json";
/** The manifest version the recipe builds (its MANIFEST_VERSION). */
export const TREES_MANIFEST_VERSION = 1;
export const TREE_FORMS = ["grown", "bare"] as const;

/** A trees manifest, validated against the kit: its recipe, version, forms, pieces and individuals. */
export function validateTreesManifest(value: unknown): RecipeManifest {
  const manifest = validateRecipeManifest(value, { recipe: "greyhaven-trees", version: TREES_MANIFEST_VERSION, forms: TREE_FORMS, pieces: TREE_PIECES });
  if (manifest.individuals !== TREE_INDIVIDUALS) throw new RecipeManifestError("$.individuals", `must be ${TREE_INDIVIDUALS}, the kit's individuals per piece`);
  return manifest;
}

/** The committed manifest, validated. */
export async function readTreesManifest(): Promise<RecipeManifest> {
  return validateTreesManifest(JSON.parse(await readFile(path.join(ROOT, TREES_MANIFEST), "utf8")));
}

/** Each piece's declared `species` input: the piece resolved from the manifest, and its SHA-256. */
export function treeSpecies(manifest: RecipeManifest, pieces: readonly TreePiece[] = TREE_PIECES) {
  return Object.fromEntries(pieces.map((piece) => {
    const bytes = recipePieceInput(resolveRecipePiece(manifest, piece));
    return [piece, { bytes, sha256: sha256Bytes(bytes) }];
  })) as Record<TreePiece, { bytes: Uint8Array; sha256: string }>;
}

export function createTreeSpec({ piece, individual = 1, level, scriptSha256, lodSha256, barkSha256, barkNormalSha256, speciesSha256, blenderVersion }: {
  piece: TreePiece; individual?: number; level: number; scriptSha256: string; lodSha256: string; barkSha256: string; barkNormalSha256: string; speciesSha256: string; blenderVersion: string;
}) {
  if (!TREE_INDIVIDUAL_NUMBERS.includes(individual)) throw new Error(`tree individual must be 1..${TREE_INDIVIDUALS}`);
  return blenderScriptSpec({
    assetId: treeKey(piece, individual),
    inputs: {
      script: { path: "greyhaven_trees.py", sha256: scriptSha256 },
      lod: { path: "nature_lod.py", sha256: lodSha256 },
      bark: { path: "bark.png", sha256: barkSha256 },
      barkNormal: { path: "bark-normal.png", sha256: barkNormalSha256 },
      species: { path: "species.json", sha256: speciesSha256 },
    },
    blenderVersion, arguments: { schemaVersion: 1, piece, level, ...(individual === 1 ? {} : { individual }) }, output: `${TREE_VARIANTS[level]}.glb`,
  });
}

/**
 * Every run of the kit (or of `pieces` × `individuals`), in build order: its piece, individual, level and spec. The
 * spec names its piece's `species` input by SHA-256, so two manifests give a run the same spec, and the same cache
 * entry, exactly when they resolve its piece the same.
 */
export function greyhavenTreeRuns(manifest: RecipeManifest, hashes: { scriptSha256: string; lodSha256: string; barkSha256: string; barkNormalSha256: string },
  blenderVersion: string, { pieces = TREE_PIECES, individuals = TREE_INDIVIDUAL_NUMBERS }: { pieces?: readonly TreePiece[]; individuals?: readonly number[] } = {}) {
  const species = treeSpecies(manifest, pieces);
  return pieces.flatMap((piece) => individuals.flatMap((individual) => TREE_VARIANTS.map((variant, level) => ({
    piece, individual, level, variant, key: treeKey(piece, individual), species: species[piece].bytes,
    spec: createTreeSpec({ piece, individual, level, ...hashes, speciesSha256: species[piece].sha256, blenderVersion }),
  }))));
}

type Built = KitPart & { piece: TreePiece; individual: number; key: string; variant: (typeof TREE_VARIANTS)[number] };

/** The catalogued bark and its normal map, imported into the object store under `root` (hydrated LFS required). */
export async function importTreeBarkSources(root: string): Promise<{ bark: AssetRef; barkNormal: AssetRef }> {
  const sources = JSON.parse(await readFile(path.join(ROOT, "catalog/sources.json"), "utf8"));
  const providers = JSON.parse(await readFile(path.join(ROOT, "catalog/providers.json"), "utf8"));
  const storage = JSON.parse(await readFile(path.join(ROOT, "catalog/storage.json"), "utf8"));
  const catalog = createAssetCatalog({ providers: providers.providers, sources: sources.sources });
  const load = async (sourceId: string) => (await importAssetCatalogStorageSource({ catalog, storage, sourceId, storageRoot: ROOT, objectStoreRoot: root })).asset as AssetRef;
  return { bark: await load(TREES_BARK_SOURCE), barkNormal: await load(TREES_BARK_NORMAL_SOURCE) };
}

export interface TreeBuildOptions {
  outDir: string;
  log?: (line: string) => void;
  /** A manifest to build instead of the committed one (a workbench's saved edit, a test's). */
  manifest?: unknown;
  /** Only these pieces and individuals (a partial kit, for checks); the whole kit by default. */
  pieces?: readonly TreePiece[];
  individuals?: readonly number[];
}

export async function buildGreyhavenTrees({ outDir, log = () => {}, manifest: given, pieces = TREE_PIECES, individuals = TREE_INDIVIDUAL_NUMBERS }: TreeBuildOptions) {
  // The manifest first: an invalid one fails here, naming its JSON path, before anything is imported or run.
  const manifest = given === undefined ? await readTreesManifest() : validateTreesManifest(given);
  for (const piece of pieces) if (!TREE_PIECES.includes(piece)) throw new Error(`${piece} is not a piece of the trees kit`);
  for (const individual of individuals) if (!TREE_INDIVIDUAL_NUMBERS.includes(individual)) throw new Error(`tree individual must be 1..${TREE_INDIVIDUALS}`);
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const source = await readBlenderRecipeSource("greyhaven_trees.py");
  const lod = await readBlenderRecipeSource("nature_lod.py");
  const { bark: barkAsset, barkNormal: barkNormalAsset } = await importTreeBarkSources(root);
  const barkBytes = new Uint8Array(await resolveAssetObject(root, barkAsset));
  const barkNormalBytes = new Uint8Array(await resolveAssetObject(root, barkNormalAsset));
  const files = { "greyhaven_trees.py": source.bytes, "nature_lod.py": lod.bytes, "bark.png": barkBytes, "bark-normal.png": barkNormalBytes };
  const hashes = { scriptSha256: source.sha256, lodSha256: lod.sha256, barkSha256: sha256Bytes(barkBytes), barkNormalSha256: sha256Bytes(barkNormalBytes) };
  const runs = greyhavenTreeRuns(manifest, hashes, source.blenderVersion, { pieces, individuals });

  const built: Built[] = [];
  // Executed and reused runs (the generation cache in each run's workspace), counted, never timed (#1042).
  const counts = { executed: [] as string[], reused: [] as string[] };
  for (const run of runs) {
    log(`generate ${run.key} ${run.variant}`);
    const before = generationCacheStatistics().misses;
    const part = await buildKitPart(root, {
      workspace: path.join(root, "pieces", `${run.key.slice(TREES_KEY_PREFIX.length + 1)}.${run.variant}`), files: { ...files, "species.json": run.species }, spec: run.spec,
    });
    counts[generationCacheStatistics().misses > before ? "executed" : "reused"].push(`${run.key}#${run.variant}`);
    built.push({ piece: run.piece, individual: run.individual, key: run.key, variant: run.variant, ...part });
  }
  log(`runs: ${counts.executed.length} executed, ${counts.reused.length} reused`);

  log("measure the descriptor");
  const tan = Math.tan((NATURE_LOD_REFERENCE_FOV_Y / 2) * Math.PI / 180);
  const assets = pieces.flatMap((piece) => individuals.map((individual) => ({ piece, individual }))).map(({ piece, individual }) => {
    const levels = built.filter((part) => part.piece === piece && part.individual === individual);
    const { document, observations } = levels[0]!;
    const bounds = documentBounds(document);
    const radius = round(Math.hypot(...[0, 1, 2].map((k) => bounds.max[k]! - bounds.min[k]!)) / 2);
    return {
      key: treeKey(piece, individual), kind: piece, individual, triangles: triangles(document), bounds,
      footprint: { width: round(bounds.max[0] - bounds.min[0]), depth: round(bounds.max[2] - bounds.min[2]), height: round(bounds.max[1]) },
      collisionMesh: observations.collisionMesh,
      ...(observations.crown ? { crown: observations.crown } : {}),
      lods: {
        boundingSphere: { center: [0, 1, 2].map((k) => round((bounds.min[k]! + bounds.max[k]!) / 2)), radius },
        levels: levels.map((level, index) => {
          const distance = TREE_LOD_DISTANCES[index];
          return { variant: level.variant, triangles: triangles(level.document), minScreenSize: distance ? Number((radius / (distance * tan)).toFixed(4)) : 0, referenceMaxDistance: distance ?? null };
        }),
      },
    };
  });
  const descriptor = {
    schema: TREES_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", handedness: "right", origin: "trunk-foot",
    placement: `The origin is the trunk's foot on the ground; the root flare runs 0.3 m below it, so a placement on uneven ground stays rooted. Turn and scale each placement; the game owns where trees stand.`,
    collision: "Every piece carries `collisionMesh`, a closed, outward-wound tube around the trunk from below the ground to its first fork (at most 3 m). Crowns are walk-through.",
    crown: "A tree with foliage carries `crown`, the axis-aligned ellipsoid round its full-detail leaf or needle cards (2nd to 98th percentile on each axis): `center` and `radii` in metres in the piece's frame (+Y up), for runtime crown-volume shading (render-engine#342).",
    individuals: `Every species ('kind') has ${TREE_INDIVIDUALS} individuals with their own silhouettes: 'individual' 1 keeps the species' key, the others are '<key>-<n>'. Mix them, and turn and scale each placement, so no silhouette repeats.`,
    wind: "Every vertex carries the custom attribute _WIND (VEC4, normalized UNSIGNED_BYTE): x the branch weight (0 on the trunk, 1 at the outermost tips), y the leaf flutter (1 on leaf cards, 0 else), z a phase in 0..1 (one per limb), w 0. COLOR_0 keeps the tint (render-engine WindWeights::Attribute).",
    lodSelection: {
      metric: NATURE_LOD_METRIC, referenceFovYDegrees: NATURE_LOD_REFERENCE_FOV_Y,
      rule: "Use the first level whose minScreenSize is at most the asset's projected bounding-sphere diameter divided by the viewport height "
        + "(radius / (distance * tan(fovY / 2)), scaled by the instance scale). referenceMaxDistance is the distance in metres at which that "
        + "level ends for an unscaled instance at referenceFovYDegrees.",
    },
    assets,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "greyhaven-trees-descriptor", mediaType: "application/json" })).asset;

  log("encode every texture as KTX2 (ktx create)");
  const delivered = await ktx2Assets(root, TREES_RELEASE, built.map((part) => part.asset));
  const selections = built.map((part, index) => ({
    key: part.key, variant: part.variant, ...(index === 0 ? { attachments: [{ name: TREES_DESCRIPTOR_ATTACHMENT }] } : {}),
  }));
  const packed = await exportKitBundle(root, {
    tarName: TREES_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor, runs: counts,
    lineage: {
      recipe: {
        script: "adapters/blender/greyhaven_trees.py", sha256: source.sha256,
        lod: { script: "adapters/blender/nature_lod.py", sha256: lod.sha256 }, blenderVersion: source.blenderVersion,
        // The species (#1042): the manifest's canonical JSON, and each piece as its runs declared it.
        manifest: { path: TREES_MANIFEST, version: manifest.version, canonicalSha256: sha256Text(canonicalJson(manifest as never)) },
        species: Object.fromEntries(pieces.map((piece) => [piece, sha256Bytes(runs.find((run) => run.piece === piece)!.species)])),
      },
      sources: {
        bark: { id: TREES_BARK_SOURCE, license: "CC0-1.0", asset: barkAsset },
        barkNormal: { id: TREES_BARK_NORMAL_SOURCE, license: "CC0-1.0", asset: barkNormalAsset },
      },
      release: TREES_RELEASE, descriptor: descriptorAsset,
      observations: Object.fromEntries(built.map((part) => {
        const { collisionMesh: _collision, ...rest } = part.observations;
        return [`${part.key}#${part.variant}`, rest];
      })),
    },
  };
}

if (import.meta.main) {
  await runKitCli("scripts/build-greyhaven-trees.ts", "greyhaven-trees", buildGreyhavenTrees, {
    descriptorFile: true, summary: (result) => ({ runs: { executed: result.runs.executed.length, reused: result.runs.reused.length } }),
  });
}
