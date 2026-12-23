// Build the Greyhaven trees kit for mmorpg (docs/greyhaven-trees.md, #568):
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-greyhaven-trees.ts [--textures full|half] --out <directory>
// Each individual of each piece (#987) and each level is one external.blender.script@1 run of
// adapters/blender/greyhaven_trees.py, imported through
// scene.import.gltf@2. The recipe grows every level from the same seeded skeleton in the same frame, so no placement
// step is needed. Every texture ships as KTX2. <directory> becomes the object-store root; the bundle is exported to
// <directory>/bundle and packed to <directory>/greyhaven-trees.kit.tar. Worldgen uses the same keys for all individuals.
//
// The species are data (#1042, docs/recipe-manifests.md): assets/recipes/greyhaven-trees.json, validated before any run.
// Each run declares its piece, resolved, as the input `species`, so its cache key covers that piece alone: rebuilt into
// the same <directory>, an edit to one species reruns that species' runs and reuses every other's. `bun
// scripts/recipe-params.ts greyhaven-trees` lists the parameters.
import path from "node:path";
import { packVegetationStreams } from "../src/vegetation-streams.js";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { NodeIO, type Document } from "@gltf-transform/core";
import { weldPrimitive } from "@gltf-transform/functions";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { runBlenderRecipe } from "../src/blender-recipe-run.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { createAssetCatalog } from "../src/catalog.js";
import { importAssetCatalogStorageSource } from "../src/catalog-storage.js";
import { generationCacheStatistics } from "../src/core.js";
import { executeGltfProductionImportOperation } from "../src/gltf-production-operations.js";
import { pinnedWorldSource } from "../src/pinned-world-source.js";
import { treeTrunkFit } from "./tree-trunk-fit.ts";
import { sha256Bytes, sha256Text } from "../src/hash.js";
import {
  HIGH_TO_LOW_RECIPE, HIGH_TO_LOW_REVIEW_ENV, highToLowTriptych, markHighToLow, normalizeHighToLowParameters, runHighToLow, surfaceArea,
} from "../src/high-to-low.js";
import { IMPOSTOR_LEVEL_RULE, buildKitImpostor } from "../src/impostor.js";
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, round, runKitCli, single, takeKitRecipePath, triangles, type KitPart } from "../src/kit-bundle.js";
import type { AssetRef } from "../src/operations.js";

type Json = Record<string, any>;
import { RecipeManifestError, buildParameters, recipePieceInput, resolveRecipePiece, validateRecipeManifest, type RecipeManifest } from "../src/recipe-manifest.js";
import { NATURE_LOD_METRIC, NATURE_LOD_REFERENCE_FOV_Y } from "./build-greyhaven-nature.ts";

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
 * Where LOD0 and lod1 end, in metres at the reference FOV: using the same distances
 * for every piece. Both are past the kit standard's 60 m and 180 m floors.
 */
export const TREE_LOD_DISTANCES = [68, 200] as const;
/**
 * Where lod2 ends and the octahedral impostor (#1060) takes over, in metres at the reference FOV: greyhaven-nature's
 * lod2 end for its trees. A 20 m tree's bounding sphere is then about 40 px high at 1080p.
 */
export const TREE_IMPOSTOR_DISTANCE = 450;
/** The impostor's material, shared by name (each piece its own atlas), as greyhaven-nature's `Impostor`. */
export const TREES_IMPOSTOR_MATERIAL = "Greyhaven_Trees_Impostor";
/** A piece's mesh.impostor.octahedral@1 parameters: the species' `impostor.*` (frames, cell, translucency). */
export const treeImpostorParameters = (manifest: RecipeManifest, piece: TreePiece) =>
  ({ ...buildParameters(resolveRecipePiece(manifest, piece), "impostor"), layout: "hemi-octahedral", material: TREES_IMPOSTOR_MATERIAL } as const);

export const treeKey = (piece: TreePiece, individual = 1) => `${TREES_KEY_PREFIX}.${piece}${individual === 1 ? "" : `-${individual}`}`;

/** The species (#1042): every piece's parameters and the family's settings, repository-relative. */
export const TREES_MANIFEST = "assets/recipes/greyhaven-trees.json";
/** The manifest version the recipe builds (its MANIFEST_VERSION). */
export const TREES_MANIFEST_VERSION = 1;
export const TREE_FORMS = ["grown", "bare", "simulated"] as const;
/**
 * A simulated piece's wood (#1039): its own material per individual, the tiling bark on TEXCOORD_0 times COLOR_0 and
 * the bake on TEXCOORD_1 (`<material>.<piece key>`).
 */
export const TREE_WOOD_MATERIAL = "Greyhaven_Trees_Wood";
/**
 * A simulated piece's thin wood (axes under 5 cm, which have no bake charts): the tiling bark times COLOR_0 and no maps,
 * one material per bark kind (`<material>.<cell>`), shared by every individual.
 */
export const TREE_TWIG_MATERIAL = "Greyhaven_Trees_Twigs";
/**
 * The bake of a simulated piece's wood (mesh.high-to-low.bake@1): object-space normals and occlusion (with the
 * source's ambient occlusion) on the charts the recipe lays out on TEXCOORD_1 (`keep-uv1`), one 256 px page per
 * individual (the recipe packs its charts for that edge, WOOD_CHARTS).
 */
export const TREE_WOOD_BAKE = { size: 256, samples: 4, margin: 2, occlusion: true, channel: "keep-uv1", maps: ["normal", "occlusion"] } as const;
/** An object-space normal map needs no tangents (docs/high-to-low.md), so the wood's primitive carries none. */
const WOOD_VALIDATOR_WARNINGS = ["MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"];

/** The pieces of `manifest` grown by the season-by-season model (#1039), in kit order. */
export const simulatedTreePieces = (manifest: RecipeManifest, pieces: readonly TreePiece[] = TREE_PIECES) =>
  pieces.filter((piece) => manifest.pieces[piece]!.form === "simulated");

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

/** Resolve mature MTree crowns against the same bark and foliage controls as younger trees.
 * Keep the seasonal workbench recipe available for explicit --recipe and --simulated-only builds. */
export function woodlandManifest(source: RecipeManifest) {
  const manifest = structuredClone(source);
  for (const [piece, radius, angle, base, card] of [
    ["oak", .5, 58, .32, [1.13, 1.65]],
    ["beech", .32, 46, .38, [.78, 1.16]],
  ] as const) {
    const mature = manifest.pieces[piece]!;
    if (mature.form !== "simulated") continue;
    const young = manifest.pieces[`${piece}-young`]!;
    const common = Object.entries(mature.params).filter(([key]) => !key.startsWith("growth.") && !key.startsWith("wood."));
    mature.form = "grown";
    mature.params = { ...young.params, ...Object.fromEntries(common), "grow.radius": radius,
      "grow.card": [...card], "grow.hull": 360, "grow.base": base, "limbs.angle": [angle, angle],
      "grow.clumping": .29, "grow.foliage": .054, "impostor.cell": 32 };
  }
  // Reserve room for connected branch collars at the existing per-species triangle budgets.
  const cardLimits = { oak: 875, beech: 875, birch: 760, alder: 830, "oak-young": 511, "beech-young": 455, sapling: 91 };
  for (const [piece, limit] of Object.entries(cardLimits)) {
    const params = manifest.pieces[piece]!.params;
    params["grow.cards"] = Math.min(Number(params["grow.cards"]), limit);
  }
  const birch = manifest.pieces.birch!.params;
  birch["grow.radius"] = Math.max(.25, Number(birch["grow.radius"]));
  birch["trunk.bend"] = Math.max(.18, Number(birch["trunk.bend"]));
  const sapling = manifest.pieces.sapling!.params;
  sapling["grow.tube"] = Math.max(.006, Number(sapling["grow.tube"]));
  manifest.pieces["oak-young"]!.params["grow.clumping"] ??= .3;
  return validateTreesManifest(manifest);
}

/** Adjust seasonal growth relative to each species' authored defaults. */
export function applyTreeGrowthSettings(manifest: RecipeManifest, settings: unknown): RecipeManifest {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new Error("tree growth settings must be an object");
  for (const key of Object.keys(settings)) {
    if (key !== "seedOffset" && key !== "branchAngleMultiplier") throw new Error(`unknown tree growth setting '${key}'`);
  }
  const seedOffset = "seedOffset" in settings ? settings.seedOffset : 0;
  const branchAngleMultiplier = "branchAngleMultiplier" in settings ? settings.branchAngleMultiplier : 1;
  if (typeof seedOffset !== "number" || !Number.isSafeInteger(seedOffset)) throw new Error("seedOffset must be a safe integer");
  if (typeof branchAngleMultiplier !== "number" || !Number.isFinite(branchAngleMultiplier) || branchAngleMultiplier <= 0) {
    throw new Error("branchAngleMultiplier must be a finite positive number");
  }
  const edited = structuredClone(manifest);
  for (const piece of simulatedTreePieces(manifest)) {
    const species = edited.pieces[piece]!;
    const angle = resolveRecipePiece(manifest, piece).params["growth.angle"];
    if (typeof angle !== "number") throw new Error(`${piece} does not declare a numeric growth.angle`);
    species.seed += seedOffset;
    if (branchAngleMultiplier !== 1) species.params["growth.angle"] = angle * branchAngleMultiplier;
  }
  return validateTreesManifest(edited);
}

/** Each piece's declared `species` input: the piece resolved from the manifest, and its SHA-256. */
export function treeSpecies(manifest: RecipeManifest, pieces: readonly TreePiece[] = TREE_PIECES) {
  return Object.fromEntries(pieces.map((piece) => {
    const bytes = recipePieceInput(resolveRecipePiece(manifest, piece));
    return [piece, { bytes, sha256: sha256Bytes(bytes) }];
  })) as Record<TreePiece, { bytes: Uint8Array; sha256: string }>;
}

/**
 * One run of the recipe. A simulated piece (#1039) also declares its growth model and wood (`simulated`): its
 * `stage: "wood"` run writes the fused wood (no levels' inputs); its `stage: "game"` run makes the wood collapsed to the
 * game budget whole again (`woodGameSha256`, welded, its UVs laid again) for the bake; and each level's run takes the
 * baked full-detail wood (`woodFullSha256`). Only reduced levels read the coarse tube recipe.
 */
export function createTreeSpec({ piece, individual = 1, level, scriptSha256, lodSha256, barkSha256, barkNormalSha256, speciesSha256, blenderVersion, simulated, stage, mtree }: {
  mtree?: { wheel: string; adapter: string };
  piece: TreePiece; individual?: number; level: number; scriptSha256: string; lodSha256: string; barkSha256: string; barkNormalSha256: string; speciesSha256: string; blenderVersion: string;
  simulated?: { growthSha256: string; woodSha256: string; woodGameSha256?: string; woodFullSha256?: string; woodTubesSha256?: string }; stage?: "wood" | "game";
}) {
  if (!TREE_INDIVIDUAL_NUMBERS.includes(individual)) throw new Error(`tree individual must be 1..${TREE_INDIVIDUALS}`);
  if (stage && (!simulated || level !== 0 || simulated.woodFullSha256 || (stage === "game") !== Boolean(simulated.woodGameSha256))) {
    throw new Error("a stage is a simulated piece's, at level 0, before its bake: wood from nothing, game from the collapsed wood");
  }
  if (simulated && !stage && !simulated.woodFullSha256) throw new Error("a simulated piece's level takes its baked full-detail wood");
  if (Boolean(simulated && !stage && level > 0) !== Boolean(simulated?.woodTubesSha256)) {
    throw new Error("the coarse wood tube recipe is required only for a reduced simulated level");
  }
  return blenderScriptSpec({
    assetId: treeKey(piece, individual),
    inputs: {
      script: { path: "greyhaven_trees.py", sha256: scriptSha256 },
      ...(stage ? {} : { lod: { path: "nature_lod.py", sha256: lodSha256 } }),
      bark: { path: "bark.png", sha256: barkSha256 },
      barkNormal: { path: "bark-normal.png", sha256: barkNormalSha256 },
      species: { path: "species.json", sha256: speciesSha256 },
      ...(mtree ? { mtree: { path: "mtree.whl", sha256: mtree.wheel }, worldSources: { path: "world_sources.py", sha256: mtree.adapter } } : {}),
      ...(simulated ? { growth: { path: "tree_growth.py", sha256: simulated.growthSha256 }, wood: { path: "tree_wood.py", sha256: simulated.woodSha256 } } : {}),
      ...(simulated?.woodGameSha256 ? { woodGame: { path: "wood-game.glb", sha256: simulated.woodGameSha256 } } : {}),
      ...(simulated?.woodFullSha256 ? { woodFull: { path: "wood-full.glb", sha256: simulated.woodFullSha256 } } : {}),
      ...(simulated?.woodTubesSha256 ? { woodTubes: { path: "tree_wood_tubes.py", sha256: simulated.woodTubesSha256 } } : {}),
    },
    blenderVersion, arguments: { schemaVersion: 1, piece, level, ...(mtree ? { triangleBudget: TREE_TRIANGLES[piece] } : {}), ...(individual === 1 ? {} : { individual }), ...(stage ? { stage } : {}) },
    output: stage ? `${stage}.glb` : `${TREE_VARIANTS[level]}.glb`,
  });
}

export type TreeRecipeHashes = { mtree?: { wheel: string; adapter: string }; scriptSha256: string; lodSha256: string; barkSha256: string; barkNormalSha256: string; growthSha256: string; woodSha256: string };

/**
 * Every run of the kit (or of `pieces` × `individuals`) whose spec is known before any runs, in build order: its piece,
 * individual, level and spec. The spec names its piece's `species` input by SHA-256, so two manifests give a run the
 * same spec, and the same cache entry, exactly when they resolve its piece the same. A simulated piece's (#1039) run is
 * its `wood` stage: its levels' runs take that wood once simplified and baked, so their specs follow from it.
 */
export function greyhavenTreeRuns(manifest: RecipeManifest, hashes: TreeRecipeHashes,
  blenderVersion: string, { pieces = TREE_PIECES, individuals = TREE_INDIVIDUAL_NUMBERS }: { pieces?: readonly TreePiece[]; individuals?: readonly number[] } = {}) {
  const species = treeSpecies(manifest, pieces);
  const { growthSha256, woodSha256, mtree, ...base } = hashes;
  return pieces.flatMap((piece) => individuals.flatMap((individual) => {
    const common = { piece, individual, key: treeKey(piece, individual), species: species[piece].bytes };
    if (manifest.pieces[piece]!.form === "simulated") {
      return [{ ...common, level: 0, variant: "wood" as const, spec: createTreeSpec({
        piece, individual, level: 0, ...base, speciesSha256: species[piece].sha256, blenderVersion, simulated: { growthSha256, woodSha256 }, stage: "wood",
      }) }];
    }
    return TREE_VARIANTS.map((variant, level) => ({
      ...common, level, variant, spec: createTreeSpec({ piece, individual, level, ...base, mtree: manifest.pieces[piece]!.form === "grown" ? mtree : undefined, speciesSha256: species[piece].sha256, blenderVersion }),
    }));
  }));
}

/**
 * A simulated piece's level as the kit ships it: its wood takes its own material (`TREE_WOOD_MATERIAL.<key>`) with
 * the bake's object-space normal map and occlusion on TEXCOORD_1, byte for byte the bake's on every level, and no
 * tangents; the leaves keep their tangents and lose the second UV set they only had from the join.
 */
export function finishSimulatedLevel(document: Document, baked: Document, key: string) {
  const bakedMaterial = baked.getRoot().listMaterials()[0]!;
  const maps = { normal: bakedMaterial.getNormalTexture(), occlusion: bakedMaterial.getOcclusionTexture() };
  if (!maps.normal || !maps.occlusion) throw new Error(`${key}: the baked wood has no normal map or occlusion`);
  const name = `${TREE_WOOD_MATERIAL}.${key.slice(TREES_KEY_PREFIX.length + 1)}`;
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const material = primitive.getMaterial()!;
      if (material.getName().startsWith(TREE_WOOD_MATERIAL)) {
        const texture = (kind: "normal" | "occlusion") => document.createTexture(`${name}.${kind}`).setImage(maps[kind]!.getImage()!).setMimeType("image/png");
        material.setName(name).setNormalTexture(texture("normal")).setOcclusionTexture(texture("occlusion"));
        material.getNormalTextureInfo()!.setTexCoord(1);
        material.getOcclusionTextureInfo()!.setTexCoord(1);
        markHighToLow(material);
        primitive.getAttribute("TANGENT")?.dispose();
      } else {
        primitive.getAttribute("TEXCOORD_1")?.dispose();
        // The twigs (thin wood, TREE_TWIG_MATERIAL) have no normal map, so no tangents either.
        if (!material.getNormalTexture()) primitive.getAttribute("TANGENT")?.dispose();
      }
      // Colours as normalized bytes, all a tint needs (the exporter writes 16-bit): a quarter less per vertex.
      const colours = primitive.getAttribute("COLOR_0");
      const array = colours?.getArray();
      if (colours && array instanceof Uint16Array && colours.getNormalized()) {
        colours.setArray(Uint8Array.from(array, (value) => Math.round((value * 255) / 65535))).setNormalized(true);
      }
      // The exporter split the wood wherever the tangents it wrote (for the leaves) differed; without them, its
      // vertices weld back to one per position and UV.
      if (!primitive.getAttribute("TANGENT")) weldPrimitive(primitive);
    }
  }
  return name;
}

type Built = KitPart & { piece: TreePiece; individual: number; key: string; variant: (typeof TREE_VARIANTS)[number] | "impostor" };
/** A simulated individual's wood (#1039): its fused source, the baked full detail and what each step observed. */
type SimulatedWood = { source: AssetRef; baked: AssetRef; observations: { wood: Json; simplify: Json; game: Json; bake: Json }; area: number; material?: string };
type TreeRecipeRunner = (...args: Parameters<typeof runBlenderRecipe>) => Promise<Awaited<ReturnType<typeof runBlenderRecipe>> & { reused?: boolean }>;

/**
 * A simulated individual's descriptor fields: how it grew (`growth`) and its wood high to low (`highToLow`, as the
 * masonry's: the material, the source, the maps on TEXCOORD_1 in object space, and each level's wood).
 */
function simulatedEntry(wood: SimulatedWood, levels: Built[]) {
  const grown = wood.observations.wood as Record<string, any>;
  const bake = wood.observations.bake as Record<string, any>;
  return {
    growth: {
      model: "self-organizing (Palubicki et al. 2009)", seasons: grown.seasons, internodes: grown.internodes, leafyShoots: grown.leafyShoots,
      stubs: grown.stubs, scars: grown.scars, roots: grown.roots,
    },
    highToLow: {
      recipe: HIGH_TO_LOW_RECIPE, material: wood.material,
      source: { triangles: grown.sourceTriangles, voxelMetres: grown.voxel, areaM2: grown.areaM2, axes: grown.chains, charts: grown.charts.charts },
      maps: {
        texCoord: 1, normalMapSpace: "object", normal: bake.size, occlusion: bake.size, areaM2: round(wood.area), coverage: bake.coverage,
        texelMetres: round(grown.charts.atlasMetres / bake.size),
      },
      levels: levels.map((level) => ({ variant: level.variant, woodTriangles: (level.observations as Record<string, number>).barkTriangles, triangles: triangles(level.document) })),
      rule: "Full detail's wood is the fused source collapsed to its budget (mesh.high-to-low.simplify@1) and baked onto the recipe's own charts on TEXCOORD_1 (bake@1, keep-uv1); lod1 and lod2 are tubes of the thicker axes on the same charts, so every level reads the one bake.",
    },
  };
}

/** The catalogued bark and its normal map, imported into the object store under `root` (hydrated LFS required). */
export async function importTreeBarkSources(root: string): Promise<{ bark: AssetRef; barkNormal: AssetRef }> {
  const sources = JSON.parse(await readFile(path.join(ROOT, "catalog/sources.json"), "utf8"));
  const providers = JSON.parse(await readFile(path.join(ROOT, "catalog/providers.json"), "utf8"));
  const storage = JSON.parse(await readFile(path.join(ROOT, "catalog/storage.json"), "utf8"));
  const catalog = createAssetCatalog({ providers: providers.providers, sources: sources.sources });
  const load = async (sourceId: string) => (await importAssetCatalogStorageSource({ catalog, storage, sourceId, storageRoot: ROOT, objectStoreRoot: root })).asset as AssetRef;
  return { bark: await load(TREES_BARK_SOURCE), barkNormal: await load(TREES_BARK_NORMAL_SOURCE) };
}

/** Read the kit's declared recipe inputs, including the scripts the simulated form needs. */
export async function readTreeRecipeInputs(root: string) {
  const [source, lod, growth, wood, woodTubes, barks] = await Promise.all([
    readBlenderRecipeSource("greyhaven_trees.py"), readBlenderRecipeSource("nature_lod.py"),
    readBlenderRecipeSource("tree_growth.py"), readBlenderRecipeSource("tree_wood.py"),
    readBlenderRecipeSource("tree_wood_tubes.py"), importTreeBarkSources(root),
  ]);
  const bark = new Uint8Array(await resolveAssetObject(root, barks.bark));
  const barkNormal = new Uint8Array(await resolveAssetObject(root, barks.barkNormal));
  return {
    barks, blenderVersion: source.blenderVersion, woodTubes,
    files: { "greyhaven_trees.py": source.bytes, "nature_lod.py": lod.bytes, "bark.png": bark, "bark-normal.png": barkNormal },
    simulatedFiles: { "tree_growth.py": growth.bytes, "tree_wood.py": wood.bytes },
    hashes: {
      scriptSha256: source.sha256, lodSha256: lod.sha256, barkSha256: sha256Bytes(bark), barkNormalSha256: sha256Bytes(barkNormal),
      growthSha256: growth.sha256, woodSha256: wood.sha256,
    },
  };
}

/**
 * Prepare one simulated individual's shared baked wood. The kit and preview then build whichever levels they need
 * from the same wood, specs and pre-KTX2 finish. The server supplies its recipe runner to reuse its generation cache.
 */
export async function prepareSimulatedTree(root: string, {
  piece, individual, species, woodTriangles, inputs, workspace, signal, runRecipe = runBlenderRecipe, log = () => {},
  count = (_label, step) => step(),
}: {
  piece: TreePiece; individual: number; species: Uint8Array; woodTriangles: unknown;
  inputs: Awaited<ReturnType<typeof readTreeRecipeInputs>>;
  workspace: (variant: string) => string; signal?: AbortSignal; runRecipe?: TreeRecipeRunner;
  log?: (line: string) => void; count?: <T>(label: string, step: () => Promise<T>) => Promise<T>;
}) {
  const key = treeKey(piece, individual);
  const { hashes, blenderVersion } = inputs;
  const files = { ...inputs.files, ...inputs.simulatedFiles, "species.json": species };
  const common = { piece, individual, ...hashes, speciesSha256: sha256Bytes(species), blenderVersion };
  const simulation = { growthSha256: hashes.growthSha256, woodSha256: hashes.woodSha256 };
  const simplify = normalizeHighToLowParameters("simplify", { triangles: woodTriangles });
  const operationOptions = signal === undefined ? {} : { signal };
  const step = <T>(name: string, run: () => Promise<T>) => {
    signal?.throwIfAborted();
    return count(`${key}#${name}`, run);
  };
  const wood = await step("wood", () => runRecipe(root, {
    workspace: workspace("wood"), files,
    spec: createTreeSpec({ ...common, level: 0, simulated: simulation, stage: "wood" }),
  }));
  log(`high to low ${key}: wood at ${simplify.triangles} triangles (mesh.high-to-low.simplify@1), baked at ${TREE_WOOD_BAKE.size} px (bake@1)`);
  const simplified = await step("wood.simplify", () => runHighToLow(root, "simplify", { parameters: simplify, inputs: { mesh: wood.glb } }, operationOptions));
  const collapsed = new Uint8Array(await resolveAssetObject(root, simplified.asset));
  const game = await step("game", () => runRecipe(root, {
    workspace: workspace("game"), files: { ...files, "wood-game.glb": collapsed },
    spec: createTreeSpec({ ...common, level: 0, simulated: { ...simulation, woodGameSha256: simplified.asset.sha256 }, stage: "game" }),
  }));
  const baked = await step("wood.bake", () => runHighToLow(root, "bake", {
    parameters: { ...TREE_WOOD_BAKE, maps: [...TREE_WOOD_BAKE.maps] }, inputs: { source: wood.glb, mesh: game.glb },
  }, operationOptions));
  const bakedBytes = new Uint8Array(await resolveAssetObject(root, baked.asset));
  const io = new NodeIO();
  const bakedDocument = await io.readBinary(bakedBytes);
  const woodResult: SimulatedWood = {
    source: wood.glb, baked: baked.asset, area: surfaceArea(bakedDocument),
    observations: { wood: wood.observations, simplify: simplified.observations, game: game.observations, bake: baked.observations },
  };
  return {
    wood: woodResult,
    async buildLevel(level: number) {
      const variant = TREE_VARIANTS[level]!;
      const woodTubes = level > 0 ? inputs.woodTubes : undefined;
      const { glb, observations, reused } = await step(variant, () => runRecipe(root, {
        workspace: workspace(variant), files: { ...files, "wood-full.glb": bakedBytes,
          ...(woodTubes ? { "tree_wood_tubes.py": woodTubes.bytes } : {}),
        },
        spec: createTreeSpec({ ...common, level, simulated: { ...simulation, woodFullSha256: baked.asset.sha256,
          ...(woodTubes ? { woodTubesSha256: woodTubes.sha256 } : {}),
        } }),
      }));
      signal?.throwIfAborted();
      const imported = single(await executeGltfProductionImportOperation(root, { inputs: { source: glb }, parameters: { policy: { allowedValidatorWarnings: [] } } }));
      const levelDocument = await io.readBinary(new Uint8Array(await resolveAssetObject(root, imported)));
      const material = finishSimulatedLevel(levelDocument, bakedDocument, key);
      const bytes = await io.writeBinary(levelDocument);
      const preview = (await storeAssetObject(root, { bytes, kind: "scene", mediaType: "model/gltf-binary" })).asset;
      const asset = single(await executeGltfProductionImportOperation(root, {
        inputs: { source: preview }, parameters: { policy: { allowedValidatorWarnings: WOOD_VALIDATOR_WARNINGS } },
      }));
      return {
        material, preview, bytes, asset, observations, reused,
        document: await io.readBinary(new Uint8Array(await resolveAssetObject(root, asset))),
      };
    },
  };
}

export interface TreeBuildOptions {
  outDir: string;
  log?: (line: string) => void;
  /** A manifest to build instead of the committed one (a workbench's saved edit, a test's). */
  manifest?: unknown;
  /** A custom manifest keeps its authored forms unless explicitly routed through MTree. */
  backend?: "mtree" | "authored";
  /** Only these pieces and individuals (a partial kit, for checks); the whole kit by default. */
  pieces?: readonly TreePiece[];
  individuals?: readonly number[];
}

export async function buildGreyhavenTrees({ outDir, log = () => {}, manifest: given, backend = given === undefined ? "mtree" : "authored", pieces = TREE_PIECES, individuals = TREE_INDIVIDUAL_NUMBERS }: TreeBuildOptions) {
  // The manifest first: an invalid one fails here, naming its JSON path, before anything is imported or run.
  const source = given === undefined ? await readTreesManifest() : validateTreesManifest(given);
  const manifest = backend === "mtree" ? woodlandManifest(source) : source;
  for (const piece of pieces) if (!TREE_PIECES.includes(piece)) throw new Error(`${piece} is not a piece of the trees kit`);
  for (const individual of individuals) if (!TREE_INDIVIDUAL_NUMBERS.includes(individual)) throw new Error(`tree individual must be 1..${TREE_INDIVIDUALS}`);
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const inputs = await readTreeRecipeInputs(root);
  const { files, hashes, blenderVersion, barks: { bark: barkAsset, barkNormal: barkNormalAsset } } = inputs;
  const external = backend === "mtree" ? {
    "mtree.whl": await pinnedWorldSource("mtree.whl"),
    "world_sources.py": (await readBlenderRecipeSource("world_sources.py")).bytes,
  } : undefined;
  const mtree = external && { wheel: sha256Bytes(external["mtree.whl"]), adapter: sha256Bytes(external["world_sources.py"]) };
  const runs = greyhavenTreeRuns(manifest, { ...hashes, mtree }, blenderVersion, { pieces, individuals });

  const built: Built[] = [];
  const woods: Record<string, SimulatedWood> = {};
  // Executed and reused runs (the generation cache in each run's workspace), counted, never timed (#1042).
  const counts = { executed: [] as string[], reused: [] as string[] };
  const count = async <T>(label: string, run: () => Promise<T>) => {
    const before = generationCacheStatistics().misses;
    const result = await run();
    counts[generationCacheStatistics().misses > before ? "executed" : "reused"].push(label);
    return result;
  };
  for (const run of runs) {
    log(`generate ${run.key} ${run.variant}`);
    const workspace = (variant: string) => path.join(root, "pieces", `${run.key.slice(TREES_KEY_PREFIX.length + 1)}.${variant}`);
    if (run.variant !== "wood") {
      const part = await count(`${run.key}#${run.variant}`, () => buildKitPart(root, { workspace: workspace(run.variant), files: { ...files, ...(run.spec.inputs.mtree ? external : {}), "species.json": run.species }, spec: run.spec }));
      built.push({ piece: run.piece, individual: run.individual, key: run.key, variant: run.variant, ...part });
      continue;
    }
    // A simulated piece (#1039): its fused wood, collapsed to the budget and baked high to low, then its levels.
    const params = resolveRecipePiece(manifest, run.piece).params;
    const { wood, buildLevel } = await prepareSimulatedTree(root, {
      piece: run.piece, individual: run.individual, species: run.species, woodTriangles: params["wood.triangles"], inputs, workspace, log, count,
    });
    woods[run.key] = wood;
    const reviewDirectory = process.env[HIGH_TO_LOW_REVIEW_ENV];
    if (reviewDirectory) {
      // The triptych (docs/high-to-low.md#the-triptych-review): the fused source, the game wood, the game wood baked.
      await mkdir(reviewDirectory, { recursive: true });
      const file = async (name: string, asset: AssetRef) => {
        const at = path.join(reviewDirectory, name);
        await writeFile(at, new Uint8Array(await resolveAssetObject(root, asset)));
        return at;
      };
      await highToLowTriptych({ out: reviewDirectory, name: `${run.key}.wood`, source: await file(`${run.key}.wood.source.glb`, wood.source),
        game: await file(`${run.key}.wood.glb`, wood.baked), log });
    }
    for (const [level, variant] of TREE_VARIANTS.entries()) {
      const { material, bytes, asset, observations, document } = await buildLevel(level);
      // Beside the run's workspace, the level as the kit ships it before the KTX2 pass, for the Blender review
      // (scripts/review-greyhaven-trees.py) and the triptych.
      await writeFile(`${workspace(variant)}.glb`, bytes);
      wood.material = material;
      built.push({ piece: run.piece, individual: run.individual, key: run.key, variant, asset, observations, document });
    }
  }
  // #1060: the last level, an octahedral impostor baked from full detail, its parameters from the species.
  const impostors: Record<string, Awaited<ReturnType<typeof buildKitImpostor>>> = {};
  for (const piece of pieces) for (const individual of individuals) {
    const key = treeKey(piece, individual);
    const levels = built.filter((part) => part.key === key);
    const impostor = await count(`${key}#impostor`, () => buildKitImpostor(root, {
      key, lod0: levels[0]!.asset, baseline: levels.at(-1)!.asset, distance: TREE_IMPOSTOR_DISTANCE, parameters: treeImpostorParameters(manifest, piece), wind: true, log,
    }));
    impostors[key] = impostor;
    built.push({ piece, individual, key, variant: "impostor", asset: impostor.asset, document: impostor.document, observations: impostor.observations });
  }
  log(`runs: ${counts.executed.length} executed, ${counts.reused.length} reused`);

  log("measure the descriptor");
  const tan = Math.tan((NATURE_LOD_REFERENCE_FOV_Y / 2) * Math.PI / 180);
  const distances = [...TREE_LOD_DISTANCES, TREE_IMPOSTOR_DISTANCE];
  const assets = pieces.flatMap((piece) => individuals.map((individual) => ({ piece, individual }))).map(({ piece, individual }) => {
    const levels = built.filter((part) => part.piece === piece && part.individual === individual);
    const { document, observations } = levels[0]!;
    const bounds = documentBounds(document);
    const radius = round(Math.hypot(...[0, 1, 2].map((k) => bounds.max[k]! - bounds.min[k]!)) / 2);
    return {
      key: treeKey(piece, individual), kind: piece, individual, triangles: triangles(document), bounds,
      footprint: { width: round(bounds.max[0] - bounds.min[0]), depth: round(bounds.max[2] - bounds.min[2]), height: round(bounds.max[1]) },
      collisionMesh: observations.collisionMesh,
      ...(mtree && observations.crown ? { growth: { generator: "MTree", ...mtree, seed: observations.seed } } : {}),
      // Omit a wrap site when the sampling bands would cut through the crown.
      ...(observations.crown && observations.crown.center[1] - observations.crown.radii[1] > 1.6
        && mtree ? { trunk: treeTrunkFit(document) } : {}),
      ...(observations.crown ? { crown: observations.crown } : {}),
      ...(woods[treeKey(piece, individual)] ? simulatedEntry(woods[treeKey(piece, individual)]!, levels.filter((level) => level.variant !== "impostor")) : {}),
      impostor: impostors[treeKey(piece, individual)]!.descriptor,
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
    schema: TREES_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", handedness: "right", origin: "trunk-foot",
    placement: `The origin is the trunk's foot on the ground; the root flare runs 0.3 m below it, so a placement on uneven ground stays rooted. Turn and scale each placement; the game owns where trees stand.`,
    collision: "Every piece carries `collisionMesh`, a closed, convex hexagonal prism around the trunk from below the ground to the first fork above shoulder height (at most 3 m). Crowns are walk-through.",
    crown: "A tree with foliage carries `crown`, the axis-aligned ellipsoid round its full-detail leaf or needle cards (2nd to 98th percentile on each axis): `center` and `radii` in metres in the piece's frame (+Y up), for runtime crown-volume shading (render-engine#342).",
    individuals: `Every species ('kind') has ${TREE_INDIVIDUALS} individuals with their own silhouettes: 'individual' 1 keeps the species' key, the others are '<key>-<n>'. Mix them, and turn and scale each placement, so no silhouette repeats.`,
    wind: "Every vertex carries the custom attribute _WIND (VEC4, normalized UNSIGNED_BYTE): x the branch weight (0 on the trunk, 1 at the outermost tips), y the leaf flutter (1 on leaf cards, 0 else), z a phase in 0..1 (one per limb), w 0; all zero on the impostor. COLOR_0 keeps the tint (render-engine WindWeights::Attribute).",
    lodSelection: {
      metric: NATURE_LOD_METRIC, referenceFovYDegrees: NATURE_LOD_REFERENCE_FOV_Y,
      rule: "Use the first level whose minScreenSize is at most the asset's projected bounding-sphere diameter divided by the viewport height "
        + "(radius / (distance * tan(fovY / 2)), scaled by the instance scale). referenceMaxDistance is the distance in metres at which that "
        + "level ends for an unscaled instance at referenceFovYDegrees.",
    },
    impostorRule: IMPOSTOR_LEVEL_RULE,
    assets,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "greyhaven-trees-descriptor", mediaType: "application/json" })).asset;

  log("encode every texture as KTX2 (ktx create)");
  const delivered = await ktx2Assets(root, TREES_RELEASE, built.map((part) => part.asset), packVegetationStreams);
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
        ...(mtree ? { mtree } : {}),
        script: "adapters/blender/greyhaven_trees.py", sha256: hashes.scriptSha256,
        lod: { script: "adapters/blender/nature_lod.py", sha256: hashes.lodSha256 }, blenderVersion,
        ...(Object.keys(woods).length ? {
          growth: { script: "adapters/blender/tree_growth.py", sha256: hashes.growthSha256 },
          wood: { script: "adapters/blender/tree_wood.py", sha256: hashes.woodSha256 },
          woodTubes: { script: "adapters/blender/tree_wood_tubes.py", sha256: inputs.woodTubes.sha256 },
        } : {}),
        impostor: { operation: "mesh.impostor.octahedral@1", script: "adapters/blender/lod_impostor.py", sha256: (await readBlenderRecipeSource("lod_impostor.py")).sha256 },
        // The species (#1042): the manifest's canonical JSON, and each piece as its runs declared it.
        manifest: { path: TREES_MANIFEST, version: source.version, canonicalSha256: sha256Text(canonicalJson(source as never)), ...(mtree ? { resolvedSha256: sha256Text(canonicalJson(manifest as never)) } : {}) },
        species: Object.fromEntries(pieces.map((piece) => [piece, sha256Bytes(runs.find((run) => run.piece === piece)!.species)])),
      },
      sources: {
        bark: { id: TREES_BARK_SOURCE, license: "CC0-1.0", asset: barkAsset },
        barkNormal: { id: TREES_BARK_NORMAL_SOURCE, license: "CC0-1.0", asset: barkNormalAsset },
      },
      release: TREES_RELEASE, descriptor: descriptorAsset,
      observations: Object.fromEntries([...built.map((part) => {
        const { collisionMesh: _collision, ...rest } = part.observations as Record<string, Json>;
        return [`${part.key}#${part.variant}`, rest];
      }), ...Object.entries(woods).map(([key, wood]) => [`${key}#wood`, wood.observations])]),
    },
  };
}

if (import.meta.main) {
  const recipePath = takeKitRecipePath(process.argv);
  const growthSettingsPath = takeKitRecipePath(process.argv, "--growth-settings");
  const mtreeAt = process.argv.indexOf("--mtree", 2);
  if (mtreeAt >= 0) process.argv.splice(mtreeAt, 1);
  const simulatedAt = process.argv.indexOf("--simulated-only", 2);
  const simulatedOnly = simulatedAt >= 0;
  if (simulatedOnly) process.argv.splice(simulatedAt, 1);
  if (simulatedOnly && mtreeAt >= 0) throw new Error("--mtree and --simulated-only select different generators");
  if (growthSettingsPath && !simulatedOnly) throw new Error("--growth-settings requires --simulated-only");
  if (growthSettingsPath && recipePath) throw new Error("use either --recipe or --growth-settings");
  await runKitCli("scripts/build-greyhaven-trees.ts", "greyhaven-trees", async (options) => {
    const base = recipePath ? validateTreesManifest(JSON.parse(await readFile(recipePath, "utf8"))) : await readTreesManifest();
    const manifest = growthSettingsPath ? applyTreeGrowthSettings(base, JSON.parse(await readFile(growthSettingsPath, "utf8"))) : base;
    const pieces = simulatedOnly ? simulatedTreePieces(manifest) : TREE_PIECES;
    if (!pieces.length) throw new Error("the trees manifest has no simulated pieces");
    const backend = simulatedOnly || (recipePath && mtreeAt < 0) ? "authored" : "mtree";
    const result = await buildGreyhavenTrees({ ...options, manifest, backend, pieces });
    if (simulatedOnly || recipePath) {
      await writeFile(path.join(options.outDir, "recipe.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    }
    return result;
  }, {
    descriptorFile: true, extraUsage: " [--mtree | --simulated-only] [--recipe <JSON> | --growth-settings <JSON>]",
    summary: (result) => ({ runs: { executed: result.runs.executed.length, reused: result.runs.reused.length } }),
  });
}
