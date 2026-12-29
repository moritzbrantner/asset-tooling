// Build the Greyhaven pines kit for mmorpg (docs/greyhaven-pines.md, #569, #844):
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-greyhaven-pines.ts [--textures full|half] --out <directory>
// Each piece and level is one external.blender.script@1 run of adapters/blender/greyhaven_pines.py, which reuses the
// greyhaven-trees recipe (skeleton, bark, clump crown) and the greyhaven-nature fir crown (conifer_crown.py), imported
// through scene.import.gltf@2. Every level grows from the same seeded skeleton in the same frame, so no placement step is
// needed. Every texture ships as KTX2. <directory> becomes the object-store root; the bundle is exported to
// <directory>/bundle and packed to <directory>/greyhaven-pines.kit.tar. No game places the kit yet.
//
// The species are data (#1042, docs/recipe-manifests.md): assets/recipes/greyhaven-pines.json, validated before any run.
// Each run declares its piece, resolved, as the input `species`, so an edit to one species reruns that species' runs
// alone (the trees' recipe is still an input of every run; the trees' manifest is not). `bun scripts/recipe-params.ts
// greyhaven-pines` lists the parameters.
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
import { IMPOSTOR_LEVEL_RULE, buildKitImpostor } from "../src/impostor.js";
import { COLLISION_PIECES_RULE, treeCollisionPieces, type WoodAxis } from "./tree-collision.ts";
import { cleanTrunkFit } from "./tree-trunk-fit.ts";
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, round, runKitCli, SCATTER_LOD_SELECTION, scatterLods, triangles, type KitPart } from "../src/kit-bundle.js";
import type { AssetRef } from "../src/operations.js";
import { RecipeManifestError, buildParameters, formIndividuals, recipePieceInput, resolveRecipePiece, validateRecipeManifest, type RecipeManifest } from "../src/recipe-manifest.js";
import { MTREE_SOURCE, readMtreeArchive } from "../src/mtree.js";
import { NATURE_LOD_DISTANCES, NATURE_LOD_REFERENCE_FOV_Y } from "../src/greyhaven-nature-lods.ts";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
export const PINE_TREES = [
  "scots-pine", "scots-pine-windswept", "spruce", "spruce-young", "pine-dead", "pine-sapling",
  // The cathedral forest's old growth (#844, mmorpg#1302).
  "spruce-giant", "silver-fir-giant", "scots-pine-giant", "spruce-pole",
] as const;
/** Walk-through scatter (#844): the scatter LOD exception, two levels and nothing drawn past 60 m. */
export const PINE_SCATTER = ["needle-litter"] as const;
export const PINE_PIECES = [...PINE_TREES, ...PINE_SCATTER] as const;
export type PinePiece = (typeof PINE_PIECES)[number];
export const PINE_VARIANTS = ["default", "lod1", "lod2"] as const;
/** The litter's levels: full detail and the reduced level. */
export const PINE_SCATTER_VARIANTS = ["default", "lod1"] as const;
const isScatter = (piece: PinePiece) => (PINE_SCATTER as readonly string[]).includes(piece);
export const pineVariants = (piece: PinePiece) => (isScatter(piece) ? PINE_SCATTER_VARIANTS : PINE_VARIANTS);
/** Scatter: no litter patch may exceed a few dozen triangles at full detail. */
export const PINE_SCATTER_TRIANGLES = 60;
/** How far the litter lies above its origin (m): the recipe's FLOAT. */
export const PINE_LITTER_FLOAT = 0.01;
export const PINES_KEY_PREFIX = "greyhaven-pines.kit";
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const PINES_RELEASE = "greyhaven-pines";
export const PINES_TAR_NAME = "greyhaven-pines.kit.tar";
export const PINES_MATERIALS = ["Greyhaven_Pines_Bark", "Greyhaven_Pines_Needles"] as const;
export const PINES_DESCRIPTOR_SCHEMA = "greyhaven-pines-descriptor-v1";
export const PINES_DESCRIPTOR_ATTACHMENT = "greyhaven-pines-descriptor";
/** The catalogued CC0 sources: the Quaternius bark (furrowed cell) and its normal map (#1023), and the Poly Haven fir twig atlas (sprig cells). */
export const PINES_SOURCES = {
  bark: "quaternius.stylized-nature-megakit-standard.bark-normaltree-png",
  barkNormal: "quaternius.stylized-nature-megakit-standard.bark-normaltree-normal-png",
  needles: "poly-haven.fir-tree-01-twig-diff-2k-jpg",
  needleAlpha: "poly-haven.fir-tree-01-twig-alpha-2k-jpg",
} as const;
/**
 * Full-detail triangle budget per tree (#1016): each at what the piece had before its crown lost its opaque core
 * (#987's build, the most of its three individuals), all below greyhaven-nature's conifer (7,115). Trees have blown
 * the game's frame budget before (mmorpg's TREE_MIN_SCREEN_SIZES), and a crown of cards without a core costs overdraw
 * besides, so a budget may only fall.
 */
export const PINE_TRIANGLES: Record<(typeof PINE_TREES)[number], number> = {
  "scots-pine": 4670, "scots-pine-windswept": 3138, spruce: 6197, "spruce-young": 2819, "pine-dead": 465, "pine-sapling": 984,
  "spruce-giant": 6957, "silver-fir-giant": 6722, "scots-pine-giant": 5845, "spruce-pole": 5540,
};
/** Where LOD0 and lod1 end, in metres at the reference FOV: greyhaven-trees' (and greyhaven-nature's) 90 m and 300 m. */
export const PINE_LOD_DISTANCES = NATURE_LOD_DISTANCES.tree;
/** Where lod2 ends and the octahedral impostor (#1060) takes over: greyhaven-trees' 450 m. The litter has none. */
export const PINE_IMPOSTOR_DISTANCE = 450;
/** The trees' impostor material, shared by name (each piece its own atlas). */
export const PINES_IMPOSTOR_MATERIAL = "Greyhaven_Pines_Impostor";
/** A tree's mesh.impostor.octahedral@1 parameters: the species' `impostor.*` (frames, cell, translucency). */
export const pineImpostorParameters = (manifest: RecipeManifest, piece: PinePiece) =>
  ({ ...buildParameters(resolveRecipePiece(manifest, piece), "impostor"), layout: "hemi-octahedral", material: PINES_IMPOSTOR_MATERIAL } as const);

/** Individuals per tree (#987, the recipe's INDIVIDUALS): the first keeps the piece's key, the others `<piece>-<n>`; the litter has one. */
export const PINE_INDIVIDUALS = 3;
export const pineIndividuals = (piece: PinePiece) => (isScatter(piece) ? [1] : Array.from({ length: PINE_INDIVIDUALS }, (_unused, index) => index + 1));
export const pineKey = (piece: PinePiece, individual = 1) => `${PINES_KEY_PREFIX}.${piece}${individual === 1 ? "" : `-${individual}`}`;

/** The species (#1042): every piece's parameters and the family's settings, repository-relative. */
export const PINES_MANIFEST = "assets/recipes/greyhaven-pines.json";
/** The manifest version the recipe builds (its MANIFEST_VERSION). */
export const PINES_MANIFEST_VERSION = 2;
export const PINE_FORMS = ["grown", "mtree", "clump", "bare", "litter"] as const;

/** A pines manifest, validated against the kit: its recipe, version, forms, pieces, individuals and levels. */
export function validatePinesManifest(value: unknown): RecipeManifest {
  const manifest = validateRecipeManifest(value, { recipe: "greyhaven-pines", version: PINES_MANIFEST_VERSION, forms: PINE_FORMS, pieces: PINE_PIECES });
  for (const piece of PINE_PIECES) {
    const form = manifest.pieces[piece]!.form;
    if (formIndividuals(manifest, form) !== pineIndividuals(piece).length) throw new RecipeManifestError(`$.forms.${form}`, `must give ${piece} the kit's ${pineIndividuals(piece).length} individual(s)`);
    if (manifest.forms[form]!.levels.length !== pineVariants(piece).length) throw new RecipeManifestError(`$.forms.${form}.levels`, `must give ${piece} the kit's ${pineVariants(piece).length} levels`);
  }
  return manifest;
}

/** The committed manifest, validated. */
export async function readPinesManifest(): Promise<RecipeManifest> {
  return validatePinesManifest(JSON.parse(await readFile(path.join(ROOT, PINES_MANIFEST), "utf8")));
}

export type PineHashes = { script: string; trees: string; conifer: string; lod: string; mtree: string; mtreeArchive: string; bark: string; barkNormal: string; needles: string; needleAlpha: string; species: string };

export function createPineSpec({ piece, individual = 1, level, hashes, blenderVersion }: {
  piece: PinePiece; individual?: number; level: number; blenderVersion: string; hashes: PineHashes;
}) {
  if (!pineIndividuals(piece).includes(individual)) throw new Error(`${piece}: individual must be one of ${pineIndividuals(piece).join(", ")}`);
  return blenderScriptSpec({
    assetId: pineKey(piece, individual),
    inputs: {
      script: { path: "greyhaven_pines.py", sha256: hashes.script },
      trees: { path: "greyhaven_trees.py", sha256: hashes.trees },
      conifer: { path: "conifer_crown.py", sha256: hashes.conifer },
      lod: { path: "nature_lod.py", sha256: hashes.lod },
      mtree: { path: "mtree_tree.py", sha256: hashes.mtree },
      mtreeArchive: { path: "modular_tree.zip", sha256: hashes.mtreeArchive },
      bark: { path: "bark.png", sha256: hashes.bark },
      barkNormal: { path: "bark-normal.png", sha256: hashes.barkNormal },
      needles: { path: "needles.jpg", sha256: hashes.needles },
      needleAlpha: { path: "needle-alpha.jpg", sha256: hashes.needleAlpha },
      species: { path: "species.json", sha256: hashes.species },
    },
    blenderVersion, arguments: { schemaVersion: 1, piece, level, ...(individual === 1 ? {} : { individual }) }, output: `${PINE_VARIANTS[level]}.glb`,
  });
}

/**
 * Every run of the kit (or of `pieces`), in build order: its piece, individual, level and spec, which names its piece's
 * `species` input by SHA-256, so an edit to one piece changes that piece's runs' specs and no other's.
 */
export function greyhavenPineRuns(manifest: RecipeManifest, hashes: Omit<PineHashes, "species">, blenderVersion: string,
  { pieces = PINE_PIECES }: { pieces?: readonly PinePiece[] } = {}) {
  return pieces.flatMap((piece) => {
    const species = recipePieceInput(resolveRecipePiece(manifest, piece));
    return pineIndividuals(piece).flatMap((individual) => pineVariants(piece).map((variant, level) => ({
      piece, individual, level, variant, key: pineKey(piece, individual), species,
      spec: createPineSpec({ piece, individual, level, hashes: { ...hashes, species: sha256Bytes(species) }, blenderVersion }),
    })));
  });
}

type Built = KitPart & { piece: PinePiece; individual: number; key: string; variant: (typeof PINE_VARIANTS)[number] | "impostor" };

export async function buildGreyhavenPines({ outDir, log = () => {}, manifest: given, pieces = PINE_PIECES }: {
  outDir: string; log?: (line: string) => void;
  /** A manifest to build instead of the committed one. */
  manifest?: unknown;
  /** Only these pieces (a partial kit, for checks); the whole kit by default. */
  pieces?: readonly PinePiece[];
}) {
  // The manifest first: an invalid one fails here, naming its JSON path, before anything is imported or run.
  const manifest = given === undefined ? await readPinesManifest() : validatePinesManifest(given);
  for (const piece of pieces) if (!PINE_PIECES.includes(piece)) throw new Error(`${piece} is not a piece of the pines kit`);
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const source = await readBlenderRecipeSource("greyhaven_pines.py");
  const trees = await readBlenderRecipeSource("greyhaven_trees.py");
  const conifer = await readBlenderRecipeSource("conifer_crown.py");
  const lod = await readBlenderRecipeSource("nature_lod.py");
  // MTree (#1138): the adapter and the pinned release archive, read and checked before anything runs.
  const mtree = await readBlenderRecipeSource("mtree_tree.py");
  const mtreeArchive = await readMtreeArchive();
  const sources = JSON.parse(await readFile(path.join(ROOT, "catalog/sources.json"), "utf8"));
  const providers = JSON.parse(await readFile(path.join(ROOT, "catalog/providers.json"), "utf8"));
  const storage = JSON.parse(await readFile(path.join(ROOT, "catalog/storage.json"), "utf8"));
  const catalog = createAssetCatalog({ providers: providers.providers, sources: sources.sources });
  const imported = {} as Record<keyof typeof PINES_SOURCES, { asset: AssetRef; bytes: Uint8Array }>;
  for (const [name, sourceId] of Object.entries(PINES_SOURCES) as [keyof typeof PINES_SOURCES, string][]) {
    const asset = (await importAssetCatalogStorageSource({ catalog, storage, sourceId, storageRoot: ROOT, objectStoreRoot: root })).asset as AssetRef;
    imported[name] = { asset, bytes: new Uint8Array(await resolveAssetObject(root, asset)) };
  }
  const files = {
    "greyhaven_pines.py": source.bytes, "greyhaven_trees.py": trees.bytes, "conifer_crown.py": conifer.bytes, "nature_lod.py": lod.bytes,
    "mtree_tree.py": mtree.bytes, "modular_tree.zip": mtreeArchive,
    "bark.png": imported.bark.bytes, "bark-normal.png": imported.barkNormal.bytes, "needles.jpg": imported.needles.bytes, "needle-alpha.jpg": imported.needleAlpha.bytes,
  };
  const hashes = {
    script: source.sha256, trees: trees.sha256, conifer: conifer.sha256, lod: lod.sha256, mtree: mtree.sha256, mtreeArchive: MTREE_SOURCE.sha256,
    bark: sha256Bytes(imported.bark.bytes), barkNormal: sha256Bytes(imported.barkNormal.bytes), needles: sha256Bytes(imported.needles.bytes), needleAlpha: sha256Bytes(imported.needleAlpha.bytes),
  };

  const runs = greyhavenPineRuns(manifest, hashes, source.blenderVersion, { pieces });
  const built: Built[] = [];
  // Executed and reused runs (the generation cache in each run's workspace), counted, never timed (#1042).
  const counts = { executed: [] as string[], reused: [] as string[] };
  for (const run of runs) {
    log(`generate ${run.key} ${run.variant}`);
    const before = generationCacheStatistics().misses;
    const part = await buildKitPart(root, {
      workspace: path.join(root, "pieces", `${run.key.slice(PINES_KEY_PREFIX.length + 1)}.${run.variant}`), files: { ...files, "species.json": run.species }, spec: run.spec,
    });
    counts[generationCacheStatistics().misses > before ? "executed" : "reused"].push(`${run.key}#${run.variant}`);
    built.push({ piece: run.piece, individual: run.individual, key: run.key, variant: run.variant, ...part });
  }
  // #1060: each tree's last level, an octahedral impostor baked from full detail, its parameters from the species.
  const impostors: Record<string, Awaited<ReturnType<typeof buildKitImpostor>>> = {};
  for (const piece of pieces.filter((piece) => !isScatter(piece))) for (const individual of pineIndividuals(piece)) {
    const key = pineKey(piece, individual);
    const levels = built.filter((part) => part.key === key);
    const impostor = await buildKitImpostor(root, {
      key, lod0: levels[0]!.asset, baseline: levels.at(-1)!.asset, distance: PINE_IMPOSTOR_DISTANCE, parameters: pineImpostorParameters(manifest, piece), wind: true, log,
    });
    counts[impostor.status === "hit" ? "reused" : "executed"].push(`${key}#impostor`);
    impostors[key] = impostor;
    built.push({ piece, individual, key, variant: "impostor", asset: impostor.asset, document: impostor.document, observations: impostor.observations });
  }
  log(`runs: ${counts.executed.length} executed, ${counts.reused.length} reused`);

  log("measure the descriptor");
  const tan = Math.tan((NATURE_LOD_REFERENCE_FOV_Y / 2) * Math.PI / 180);
  const distances = [...PINE_LOD_DISTANCES, PINE_IMPOSTOR_DISTANCE];
  const assets = pieces.flatMap((piece) => pineIndividuals(piece).map((individual) => ({ piece, individual }))).map(({ piece, individual }) => {
    const levels = built.filter((part) => part.piece === piece && part.individual === individual);
    const { document, observations } = levels[0]!;
    const bounds = documentBounds(document);
    const radius = round(Math.hypot(...[0, 1, 2].map((k) => bounds.max[k]! - bounds.min[k]!)) / 2);
    const footprint = { width: round(bounds.max[0] - bounds.min[0]), depth: round(bounds.max[2] - bounds.min[2]), height: round(bounds.max[1]) };
    if (isScatter(piece)) {
      return {
        key: pineKey(piece), kind: piece, triangles: triangles(document), bounds, footprint, collision: "none", origin: "patch-centre-on-ground",
        litterQuads: observations.litterQuads,
        ...scatterLods(bounds, levels.map((level) => ({ variant: level.variant, triangles: triangles(level.document) }))),
      };
    }
    return {
      key: pineKey(piece, individual), kind: piece, individual, triangles: triangles(document), bounds, footprint,
      collisionMesh: observations.collisionMesh,
      collisionPieces: treeCollisionPieces(document, observations.wood as WoodAxis[]),
      // Where ivy and moss fit round the trunk (#1135), where the bark is one clean tapering trunk.
      ...((trunk) => trunk ? { trunk } : {})(cleanTrunkFit(document)),
      ...(observations.crown ? { crown: observations.crown } : {}),
      impostor: impostors[pineKey(piece, individual)]!.descriptor,
      lods: {
        boundingSphere: { center: [0, 1, 2].map((k) => round((bounds.min[k]! + bounds.max[k]!) / 2)), radius },
        levels: levels.map((level, index) => {
          const distance = distances[index];
          return { variant: level.variant, triangles: triangles(level.document), minScreenSize: distance ? Number((radius / (distance * tan)).toFixed(4)) : 0, referenceMaxDistance: distance ?? null };
        }),
      },
    };
  });
  const descriptor = {
    schema: PINES_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", handedness: "right", origin: "trunk-foot",
    placement: "The origin is the trunk's foot on the ground; the root flare runs 0.3 m below it, so a placement on uneven ground stays rooted. "
      + "The windswept pine leans towards +X; turn it so it leans away from the prevailing wind. Turn and scale each placement; the game owns where trees stand. "
      + "The giants' buttress roots run up to 3 m out over the ground from the trunk, half sunk. "
      + `needle-litter's origin is the patch's centre on the ground; it lies flat ${PINE_LITTER_FLOAT * 100} cm above it (overlapping quads a millimetre apart), so it doesn't z-fight the terrain; `
      + "on a slope, tilt it with the ground or sink the origin a few centimetres.",
    trunk: "Where the bark is one tapering trunk from the foot to 1.6 m, an individual declares `trunk`, in metres in its frame: `foot` the bark's radius about the trunk at 0.15 and 0.25 m, `middle` at 0.8, 1.2 and 1.6 m, and `centre` the trunk axis' (x, z) there, for ivy's column wrap and moss's foot ring. Saplings, young spruces and spruces whose whorls reach below 1.6 m declare none.",
    individuals: `Every tree ('kind') has ${PINE_INDIVIDUALS} individuals with their own silhouettes: 'individual' 1 keeps the tree's key, the others are '<key>-<n>'; needle-litter has one. Mix them, and turn and scale each placement.`,
    wind: "Every vertex carries the custom attribute _WIND (VEC4, normalized UNSIGNED_BYTE): x the branch weight (0 on the trunk, rising along each limb to 1 at its tip), y the leaf flutter (1 on needle cards, 0 else), z a phase in 0..1 (one per limb, shared by its needles), w 0; all zero on needle-litter and the impostor. COLOR_0 keeps the tint (render-engine WindWeights::Attribute).",
    collision: "Every tree carries `collisionMesh`, a closed, outward-wound tube around the trunk from below the ground to its first fork (at most 3 m). "
      + "Crowns, limb stubs and buttress roots are walk-through. needle-litter declares `collision: \"none\"`.",
    collisionPieces: COLLISION_PIECES_RULE,
    crown: "A tree with foliage carries `crown`, the axis-aligned ellipsoid round its full-detail leaf or needle cards (2nd to 98th percentile on each axis): `center` and `radii` in metres in the piece's frame (+Y up), for runtime crown-volume shading (render-engine#342).",
    lodSelection: SCATTER_LOD_SELECTION,
    impostorRule: IMPOSTOR_LEVEL_RULE,
    assets,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "greyhaven-pines-descriptor", mediaType: "application/json" })).asset;

  log("encode every texture as KTX2 (ktx create)");
  const delivered = await ktx2Assets(root, PINES_RELEASE, built.map((part) => part.asset));
  const selections = built.map((part, index) => ({
    key: part.key, variant: part.variant, ...(index === 0 ? { attachments: [{ name: PINES_DESCRIPTOR_ATTACHMENT }] } : {}),
  }));
  const packed = await exportKitBundle(root, {
    tarName: PINES_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor, runs: counts,
    lineage: {
      recipe: {
        script: "adapters/blender/greyhaven_pines.py", sha256: source.sha256,
        trees: { script: "adapters/blender/greyhaven_trees.py", sha256: trees.sha256 },
        conifer: { script: "adapters/blender/conifer_crown.py", sha256: conifer.sha256 },
        lod: { script: "adapters/blender/nature_lod.py", sha256: lod.sha256 }, blenderVersion: source.blenderVersion,
        // MTree (#1138): the adapter, and the pinned release it runs (core MIT, add-on GPL-3.0-or-later; the meshes are not GPL).
        mtree: { script: "adapters/blender/mtree_tree.py", sha256: mtree.sha256, source: MTREE_SOURCE },
        impostor: { operation: "mesh.impostor.octahedral@1", script: "adapters/blender/lod_impostor.py", sha256: (await readBlenderRecipeSource("lod_impostor.py")).sha256 },
        // The species (#1042): the manifest's canonical JSON, and each piece as its runs declared it.
        manifest: { path: PINES_MANIFEST, version: manifest.version, canonicalSha256: sha256Text(canonicalJson(manifest as never)) },
        species: Object.fromEntries(pieces.map((piece) => [piece, sha256Bytes(runs.find((run) => run.piece === piece)!.species)])),
      },
      sources: Object.fromEntries(Object.entries(PINES_SOURCES).map(([name, id]) => [name, { id, license: "CC0-1.0", asset: imported[name as keyof typeof PINES_SOURCES].asset }])),
      release: PINES_RELEASE, descriptor: descriptorAsset,
      observations: Object.fromEntries(built.map((part) => {
        const { collisionMesh: _collision, ...rest } = part.observations;
        return [`${part.key}#${part.variant}`, rest];
      })),
    },
  };
}

if (import.meta.main) {
  await runKitCli("scripts/build-greyhaven-pines.ts", "greyhaven-pines", buildGreyhavenPines, {
    descriptorFile: true, summary: (result) => ({ runs: { executed: result.runs.executed.length, reused: result.runs.reused.length } }),
  });
}
