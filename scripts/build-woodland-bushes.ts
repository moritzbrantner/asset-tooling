// Build the woodland-edge bush kit (docs/woodland-bushes.md, #532, #1494):
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-woodland-bushes.ts [--textures full|half] --out <directory>
// Each level of each piece is one external.blender.script@1 run of adapters/blender/woodland_bushes.py, which grows it with
// MTree through greyhaven_trees.py and frames every level on the same footprint, imported through scene.import.gltf@2;
// the last level is an octahedral impostor. Every texture ships as KTX2. <directory> becomes the object-store root; the bundle is exported to
// <directory>/bundle and packed to <directory>/woodland-bushes.kit.tar.
import path from "node:path";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { sha256Bytes } from "../src/hash.js";
import { IMPOSTOR_LEVEL_RULE, buildKitImpostor } from "../src/impostor.js";
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, round, runKitCli, takeKitRecipePath, triangles } from "../src/kit-bundle.js";
import { MTREE_SOURCE, readMtreeArchive } from "../src/mtree.js";
import { NATURE_LOD_METRIC, NATURE_LOD_REFERENCE_FOV_Y } from "../src/greyhaven-nature-lods.ts";
import { packVegetationStreams } from "../src/vegetation-streams.js";
import { TREES_BARK_NORMAL_SOURCE, TREES_BARK_SOURCE, importTreeBarkSources } from "./build-greyhaven-trees.ts";

export const WOODLAND_BUSH_KINDS = ["hazel", "holly", "bramble", "hawthorn", "juniper", "elder"] as const;
export const WOODLAND_BUSH_VARIANTS = [1, 2] as const;
export type WoodlandBushKind = (typeof WOODLAND_BUSH_KINDS)[number];
export const WOODLAND_BUSHES_KEY_PREFIX = "woodland-bushes.kit";
export const WOODLAND_BUSHES_DESCRIPTOR_SCHEMA = "woodland-bushes-descriptor-v1";
export const WOODLAND_BUSHES_DESCRIPTOR_ATTACHMENT = "woodland-bushes-descriptor";
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const WOODLAND_BUSHES_RELEASE = "woodland-bushes";
export const WOODLAND_BUSHES_TAR_NAME = "woodland-bushes.kit.tar";
/** The recipe's levels, by its `level` argument. */
export const WOODLAND_BUSH_LEVELS = ["default", "lod1", "lod2"] as const;
/** The cut-out twigs (its name since the first release), and the wood with lod2's leaf core. */
export const WOODLAND_BUSH_MATERIALS = ["Leaves_Bush_Woodland", "Leaves_Core_Woodland"] as const;
/** Triangles a piece may have at full detail: a bush is planted by the hundred, so about a third of a grown tree's. */
export const WOODLAND_BUSH_TRIANGLES = 3000;
/**
 * Where LOD0 and lod1 end, in metres at the reference field of view. Fixed distances rather than screen sizes, so a small
 * bush doesn't drop to the plain hull sooner than a large one; at 180 m the hull is about 15 pixels tall at 1080p.
 */
export const WOODLAND_BUSH_LOD_DISTANCES = [60, 180] as const;
/**
 * Where lod2 ends and the octahedral impostor (#1060) takes over: greyhaven-nature's bush distance. A 3.4 m bounding
 * sphere (the hazel's) is then about 13 px high at 1080p, so each of the 16 x 16 views is 16 px.
 */
export const WOODLAND_BUSH_IMPOSTOR_DISTANCE = 240;
export const WOODLAND_BUSH_IMPOSTOR = { layout: "hemi-octahedral", frames: 16, cell: 16, translucency: 1, material: "Woodland_Bushes_Impostor" } as const;

export const woodlandBushKey =(kind: WoodlandBushKind, variant: number) => `${WOODLAND_BUSHES_KEY_PREFIX}.${kind}-${variant}`;
export const WOODLAND_BUSH_PIECES = WOODLAND_BUSH_KINDS.flatMap((kind) => WOODLAND_BUSH_VARIANTS.map((variant) => ({ kind, variant, key: woodlandBushKey(kind, variant) })));

const WOODLAND_BUSH_RECIPE = "woodland-bushes";
const MIN_SEED = 5321 - 10000;
const MAX_SEED = 5372 + 10000;

function recipeObject(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${label} must be an object`);
  return Object.fromEntries(Object.entries(value));
}

function validateSpread(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0.75 || value > 1.35) {
    throw new Error("spreadMultiplier must be a finite number from 0.75 to 1.35");
  }
  return value;
}

export function validateWoodlandBushGrowthSettings(value: unknown) {
  const settings = recipeObject(value, "Woodland bush growth settings");
  for (const key of Object.keys(settings)) {
    if (key !== "seedOffset" && key !== "spreadMultiplier") throw new Error(`unknown woodland bush growth setting '${key}'`);
  }
  const seedOffset = Object.hasOwn(settings, "seedOffset") ? settings.seedOffset : 0;
  if (typeof seedOffset !== "number" || !Number.isInteger(seedOffset) || seedOffset < -10000 || seedOffset > 10000) {
    throw new Error("seedOffset must be an integer from -10000 to 10000");
  }
  return { seedOffset, spreadMultiplier: validateSpread(Object.hasOwn(settings, "spreadMultiplier") ? settings.spreadMultiplier : 1) };
}

export function resolveWoodlandBushRecipe(value: unknown = {}) {
  const { seedOffset, spreadMultiplier } = validateWoodlandBushGrowthSettings(value);
  return {
    recipe: WOODLAND_BUSH_RECIPE,
    schemaVersion: 1,
    pieces: WOODLAND_BUSH_PIECES.map(({ key, kind, variant }) => ({
      key, seed: 5320 + 10 * WOODLAND_BUSH_KINDS.indexOf(kind) + variant + seedOffset, spreadMultiplier,
    })),
  };
}

export function validateWoodlandBushRecipe(value: unknown) {
  const input = recipeObject(value, "Woodland bush recipe");
  if (input.recipe !== WOODLAND_BUSH_RECIPE || input.schemaVersion !== 1 || Object.keys(input).length !== 3 ||
      !Array.isArray(input.pieces) || input.pieces.length !== WOODLAND_BUSH_PIECES.length) {
    throw new Error("woodland-bushes recipe schemaVersion 1 requires all twelve pieces");
  }
  const pieces: unknown[] = input.pieces;
  return {
    recipe: WOODLAND_BUSH_RECIPE,
    schemaVersion: 1,
    pieces: WOODLAND_BUSH_PIECES.map(({ key }, index) => {
      const piece = recipeObject(pieces[index], key);
      if (piece.key !== key || Object.keys(piece).length !== 3) throw new Error(`expected recipe piece '${key}' with seed and spreadMultiplier`);
      const seed = piece.seed;
      if (typeof seed !== "number" || !Number.isInteger(seed) || seed < MIN_SEED || seed > MAX_SEED) {
        throw new Error(`${key}: seed must be an integer from ${MIN_SEED} to ${MAX_SEED}`);
      }
      return { key, seed, spreadMultiplier: validateSpread(piece.spreadMultiplier) };
    }),
  };
}

type BushGrowth = Pick<ReturnType<typeof resolveWoodlandBushRecipe>["pieces"][number], "seed" | "spreadMultiplier">;

/** The recipes and sources every run declares, by input name: the file it reads. */
const BUSH_INPUTS = {
  script: "woodland_bushes.py", trees: "greyhaven_trees.py", orchard: "village_orchard.py", lod: "nature_lod.py", mtreeTree: "mtree_tree.py",
  mtreeArchive: "modular_tree.zip", bark: "bark.png", barkNormal: "bark-normal.png",
} as const;
type BushInputs = Record<keyof typeof BUSH_INPUTS, { path: string; sha256: string }>;

/** Every file a run declares, with its hash (the hydrated bark payloads and the pinned MTree archive required). */
export async function readWoodlandBushInputs(root: string) {
  const barks = await importTreeBarkSources(root);
  const recipes = ["script", "trees", "orchard", "lod", "mtreeTree"] as const;
  const sources = await Promise.all(recipes.map((name) => readBlenderRecipeSource(BUSH_INPUTS[name])));
  const files: Record<string, Uint8Array> = {
    ...Object.fromEntries(recipes.map((name, index) => [BUSH_INPUTS[name], sources[index]!.bytes])),
    [BUSH_INPUTS.mtreeArchive]: await readMtreeArchive(),
    [BUSH_INPUTS.bark]: new Uint8Array(await resolveAssetObject(root, barks.bark)),
    [BUSH_INPUTS.barkNormal]: new Uint8Array(await resolveAssetObject(root, barks.barkNormal)),
  };
  const inputs = Object.fromEntries(Object.entries(BUSH_INPUTS).map(([name, file]) => [name, { path: file, sha256: sha256Bytes(files[file]!) }])) as BushInputs;
  return { files, inputs, barks, blenderVersion: sources[0]!.blenderVersion };
}

export function createWoodlandBushSpec({ kind, variant, level = 0, inputs, blenderVersion, growth = resolveWoodlandBushRecipe().pieces.find((piece) => piece.key === woodlandBushKey(kind, variant))! }: {
  kind: WoodlandBushKind; variant: number; level?: number; inputs: BushInputs; blenderVersion: string; growth?: BushGrowth;
}) {
  return blenderScriptSpec({
    assetId: woodlandBushKey(kind, variant), inputs, blenderVersion,
    arguments: { schemaVersion: 3, kind, variant, level, seed: growth.seed, spreadMultiplier: growth.spreadMultiplier },
    output: `${WOODLAND_BUSH_LEVELS[level]}.glb`,
  });
}

export async function buildWoodlandBushes({ outDir, recipe: input = resolveWoodlandBushRecipe(), log = () => {} }: {
  outDir: string; recipe?: ReturnType<typeof resolveWoodlandBushRecipe>; log?: (line: string) => void;
}) {
  const recipe = validateWoodlandBushRecipe(input);
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const { files, inputs, barks, blenderVersion } = await readWoodlandBushInputs(root);
  const built = [];
  for (const [index, { kind, variant, key }] of WOODLAND_BUSH_PIECES.entries()) {
    const levels = [];
    for (const [level, name] of WOODLAND_BUSH_LEVELS.entries()) {
      log(`generate ${key} ${name}`);
      const part = await buildKitPart(root, {
        workspace: path.join(root, "pieces", `${kind}-${variant}.${name}`), files,
        spec: createWoodlandBushSpec({ kind, variant, level, inputs, blenderVersion, growth: recipe.pieces[index]! }),
      });
      levels.push({ variant: name as string, asset: part.asset, document: part.document, triangles: triangles(part.document), observations: part.observations });
    }
    // #1060: the last level, an octahedral impostor baked from full detail.
    const impostor = await buildKitImpostor(root, {
      key, lod0: levels[0]!.asset, baseline: levels.at(-1)!.asset, distance: WOODLAND_BUSH_IMPOSTOR_DISTANCE, parameters: WOODLAND_BUSH_IMPOSTOR, wind: true, log,
    });
    levels.push({ variant: "impostor", asset: impostor.asset, document: impostor.document, triangles: triangles(impostor.document), observations: impostor.observations });
    built.push({ kind, variant, key, levels, impostor: impostor.descriptor });
  }

  log("measure the descriptor");
  const tan = Math.tan((NATURE_LOD_REFERENCE_FOV_Y / 2) * Math.PI / 180);
  const assets = built.map((item) => {
    const bounds = documentBounds(item.levels[0]!.document);
    const radius = Math.hypot(...[0, 1, 2].map((axis) => bounds.max[axis]! - bounds.min[axis]!)) / 2;
    const distances = [...WOODLAND_BUSH_LOD_DISTANCES, WOODLAND_BUSH_IMPOSTOR_DISTANCE];
    return {
      key: item.key, kind: item.kind, shape: item.variant, bounds, collision: "none",
      footprint: { width: round(bounds.max[0] - bounds.min[0]), depth: round(bounds.max[2] - bounds.min[2]), height: round(bounds.max[1] - bounds.min[1]) },
      growth: { generator: "MTree", archive: MTREE_SOURCE.sha256, seed: item.levels[0]!.observations.seed },
      crown: item.levels[0]!.observations.crown,
      impostor: item.impostor,
      lods: {
        boundingSphere: { center: [0, 1, 2].map((axis) => round((bounds.min[axis]! + bounds.max[axis]!) / 2)), radius: round(radius) },
        levels: item.levels.map(({ variant, triangles: count }, index) => {
          const distance = distances[index];
          return { variant, triangles: count, minScreenSize: distance ? Number((radius / (distance * tan)).toFixed(4)) : 0, referenceMaxDistance: distance ?? null };
        }),
      },
    };
  });
  const descriptor = {
    schema: WOODLAND_BUSHES_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", handedness: "right", origin: "footprint-base-center",
    collision: "Walk-through foliage: every piece declares `collision: \"none\"`. The consumer owns placement and any blocking volume.",
    crown: "Every piece carries `crown`, the axis-aligned ellipsoid round its full-detail twig cards (2nd to 98th percentile on each axis): `center` and `radii` in metres in the piece's frame (+Y up), for runtime crown-volume shading (render-engine#342).",
    wind: "Every vertex carries the custom attribute _WIND (VEC4, normalized UNSIGNED_BYTE): x the branch weight (0 at the foot, 1 at the outermost tips), y the leaf flutter (1 on leaf, berry and blossom cards, 0 else), z a phase in 0..1 (one per stem, its twigs close to it), w 0; all zero on the impostor. COLOR_0 keeps the tint (render-engine WindWeights::Attribute), as greyhaven-trees' trees.",
    lodSelection: {
      metric: NATURE_LOD_METRIC, referenceFovYDegrees: NATURE_LOD_REFERENCE_FOV_Y,
      rule: "Use the first level whose minScreenSize is at most the asset's projected bounding-sphere diameter divided by the viewport height "
        + "(radius / (distance * tan(fovY / 2)), scaled by the instance scale). referenceMaxDistance is the distance in metres at which that "
        + "level ends for an unscaled instance at referenceFovYDegrees.",
    },
    impostorRule: IMPOSTOR_LEVEL_RULE,
    assets,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "woodland-bushes-descriptor", mediaType: "application/json" })).asset;

  log("encode every texture as KTX2 (ktx create)");
  const delivered = await ktx2Assets(root, WOODLAND_BUSHES_RELEASE, built.flatMap((item) => item.levels.map((level) => level.asset)), packVegetationStreams);
  const selections = built.flatMap((item) => item.levels.map(({ variant }) => ({ key: item.key, variant })))
    .map((selection, index) => ({ ...selection, ...(index === 0 ? { attachments: [{ name: WOODLAND_BUSHES_DESCRIPTOR_ATTACHMENT }] } : {}) }));
  const packed = await exportKitBundle(root, {
    tarName: WOODLAND_BUSHES_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor, recipe,
    lineage: {
      recipe: {
        ...Object.fromEntries((["trees", "orchard", "lod", "mtreeTree"] as const).map((name) => [name, { script: `adapters/blender/${inputs[name].path}`, sha256: inputs[name].sha256 }])),
        script: "adapters/blender/woodland_bushes.py", sha256: inputs.script.sha256, blenderVersion, mtree: { id: MTREE_SOURCE.id, version: MTREE_SOURCE.version, sha256: MTREE_SOURCE.sha256 },
        impostor: { operation: "mesh.impostor.octahedral@1", script: "adapters/blender/lod_impostor.py", sha256: (await readBlenderRecipeSource("lod_impostor.py")).sha256 },
      },
      sources: {
        bark: { id: TREES_BARK_SOURCE, license: "CC0-1.0", asset: barks.bark },
        barkNormal: { id: TREES_BARK_NORMAL_SOURCE, license: "CC0-1.0", asset: barks.barkNormal },
      },
      release: WOODLAND_BUSHES_RELEASE, descriptor: descriptorAsset, resolvedRecipeSha256: sha256Bytes(Buffer.from(canonicalJson(recipe))),
      observations: Object.fromEntries(built.flatMap((item) => item.levels.map((level) => [`${item.key}#${level.variant}`, level.observations]))),
    },
  };
}

if (import.meta.main) {
  const recipePath = takeKitRecipePath(process.argv);
  const growthSettingsPath = takeKitRecipePath(process.argv, "--growth-settings");
  if (growthSettingsPath && recipePath) throw new Error("use either --recipe or --growth-settings");
  await runKitCli("scripts/build-woodland-bushes.ts", "woodland-bushes", async (options) => {
    const settings = growthSettingsPath ? validateWoodlandBushGrowthSettings(JSON.parse(await readFile(growthSettingsPath, "utf8"))) : undefined;
    const recipe = recipePath ? validateWoodlandBushRecipe(JSON.parse(await readFile(recipePath, "utf8"))) : resolveWoodlandBushRecipe(settings);
    const result = await buildWoodlandBushes({ ...options, recipe });
    await writeFile(path.join(options.outDir, "recipe.json"), `${JSON.stringify(result.recipe, null, 2)}\n`);
    const settingsFile = path.join(options.outDir, "growth-settings.json");
    if (settings) await writeFile(settingsFile, `${JSON.stringify(settings, null, 2)}\n`);
    else await rm(settingsFile, { force: true });
    return result;
  }, { descriptorFile: true, extraUsage: " [--recipe <JSON> | --growth-settings <JSON>]" });
}
