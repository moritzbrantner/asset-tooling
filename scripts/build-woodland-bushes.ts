// Build the woodland-edge bush kit for mmorpg (docs/woodland-bushes.md, #532):
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-woodland-bushes.ts [--textures full|half] --out <directory>
// Each piece is one external.blender.script@1 run of adapters/blender/woodland_bushes.py, imported through
// scene.import.gltf@2 and placed on its footprint; adapters/blender/nature_lod.py then makes lod1 and lod2 from it in
// the same frame. Every texture ships as KTX2. <directory> becomes the object-store root; the bundle is exported to
// <directory>/bundle and packed to <directory>/woodland-bushes.kit.tar.
import path from "node:path";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { executeGltfPlaceOperation } from "../src/gltf-place-operations.js";
import { sha256Bytes } from "../src/hash.js";
import { IMPOSTOR_LEVEL_RULE, buildKitImpostor } from "../src/impostor.js";
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, round, runKitCli, single, takeKitRecipePath, triangles } from "../src/kit-bundle.js";
import { NATURE_LOD_METRIC, NATURE_LOD_RECIPES, NATURE_LOD_REFERENCE_FOV_Y, NATURE_LOD_VARIANTS } from "../src/greyhaven-nature-lods.ts";

export const WOODLAND_BUSH_KINDS = ["hazel", "holly", "bramble", "hawthorn", "juniper", "elder"] as const;
export const WOODLAND_BUSH_VARIANTS = [1, 2] as const;
export type WoodlandBushKind = (typeof WOODLAND_BUSH_KINDS)[number];
export const WOODLAND_BUSHES_KEY_PREFIX = "woodland-bushes.kit";
export const WOODLAND_BUSHES_DESCRIPTOR_SCHEMA = "woodland-bushes-descriptor-v1";
export const WOODLAND_BUSHES_DESCRIPTOR_ATTACHMENT = "woodland-bushes-descriptor";
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const WOODLAND_BUSHES_RELEASE = "woodland-bushes";
export const WOODLAND_BUSHES_TAR_NAME = "woodland-bushes.kit.tar";
/** Triangles a piece may have at full detail: bushes are numerous, so they stay near the greyhaven-nature bushes. */
export const WOODLAND_BUSH_TRIANGLES = 780;
/** nature_lod.py arguments. lod1 keeps a third of the cards (grown by 0.8 / sqrt(keep)), so it is at most half of LOD0 despite the kept core. */
export const WOODLAND_BUSH_LODS = [{ ...NATURE_LOD_RECIPES.bush[0], keep: 0.33, grow: 0.8 }, { ...NATURE_LOD_RECIPES.bush[1], gain: 0.72 }] as const;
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

export function createWoodlandBushSpec({ kind, variant, scriptSha256, bushSha256, blenderVersion, growth }: {
  kind: WoodlandBushKind; variant: number; scriptSha256: string; bushSha256: string; blenderVersion: string; growth?: BushGrowth;
}) {
  return blenderScriptSpec({
    assetId: woodlandBushKey(kind, variant),
    inputs: { script: { path: "woodland_bushes.py", sha256: scriptSha256 }, bush: { path: "nature_bush.py", sha256: bushSha256 } },
    blenderVersion,
    arguments: growth ? { schemaVersion: 2, kind, variant, seed: growth.seed, spreadMultiplier: growth.spreadMultiplier } : { schemaVersion: 1, kind, variant },
    output: "bush.glb",
  });
}

export async function buildWoodlandBushes({ outDir, recipe: input = resolveWoodlandBushRecipe(), log = () => {} }: {
  outDir: string; recipe?: ReturnType<typeof resolveWoodlandBushRecipe>; log?: (line: string) => void;
}) {
  const recipe = validateWoodlandBushRecipe(input);
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const source = await readBlenderRecipeSource("woodland_bushes.py");
  const bush = await readBlenderRecipeSource("nature_bush.py");
  const lodRecipe = await readBlenderRecipeSource("nature_lod.py");
  const io = new NodeIO();
  const built = [];
  for (const [index, { kind, variant, key }] of WOODLAND_BUSH_PIECES.entries()) {
    log(`generate ${key}`);
    const part = await buildKitPart(root, {
      workspace: path.join(root, "bushes", `${kind}-${variant}`),
      files: { "woodland_bushes.py": source.bytes, "nature_bush.py": bush.bytes },
      spec: createWoodlandBushSpec({ kind, variant, scriptSha256: source.sha256, bushSha256: bush.sha256, blenderVersion: source.blenderVersion, growth: recipe.pieces[index]! }),
    });
    const placed = single(await executeGltfPlaceOperation(root, { inputs: { source: part.asset }, parameters: { parentName: key, anchor: "footprint-base-center", policy: { allowedValidatorWarnings: [] } } }));
    const placedBytes = new Uint8Array(await resolveAssetObject(root, placed));
    const document = await io.readBinary(placedBytes);
    const lods = [];
    for (const [index, variantName] of NATURE_LOD_VARIANTS.entries()) {
      const level = await buildKitPart(root, {
        workspace: path.join(root, "lods", `${kind}-${variant}-${variantName}`),
        files: { "nature_lod.py": lodRecipe.bytes, "source.glb": placedBytes },
        spec: blenderScriptSpec({
          assetId: key, blenderVersion: lodRecipe.blenderVersion, output: `${variantName}.glb`, arguments: { schemaVersion: 1, ...WOODLAND_BUSH_LODS[index]! },
          inputs: { script: { path: "nature_lod.py", sha256: lodRecipe.sha256 }, source: { path: "source.glb", sha256: sha256Bytes(placedBytes) } },
        }),
      });
      lods.push({ variant: variantName, asset: level.asset, triangles: triangles(level.document), observations: level.observations });
    }
    // #1060: the last level, an octahedral impostor baked from the placed full detail.
    const impostor = await buildKitImpostor(root, {
      key, lod0: placed, baseline: lods.at(-1)!.asset, distance: WOODLAND_BUSH_IMPOSTOR_DISTANCE, parameters: WOODLAND_BUSH_IMPOSTOR, log,
    });
    lods.push({ variant: "impostor", asset: impostor.asset, triangles: triangles(impostor.document), observations: impostor.observations });
    built.push({ kind, variant, key, asset: placed, document, triangles: triangles(document), observations: part.observations, lods, impostor: impostor.descriptor });
  }

  log("measure the descriptor");
  const tan = Math.tan((NATURE_LOD_REFERENCE_FOV_Y / 2) * Math.PI / 180);
  const assets = built.map((item) => {
    const bounds = documentBounds(item.document);
    const radius = Math.hypot(...[0, 1, 2].map((axis) => bounds.max[axis]! - bounds.min[axis]!)) / 2;
    const levels = [{ variant: "default", triangles: item.triangles }, ...item.lods.map(({ variant, triangles: count }) => ({ variant, triangles: count }))];
    const distances = [...WOODLAND_BUSH_LOD_DISTANCES, WOODLAND_BUSH_IMPOSTOR_DISTANCE];
    return {
      key: item.key, kind: item.kind, shape: item.variant, bounds, collision: "none",
      footprint: { width: round(bounds.max[0] - bounds.min[0]), depth: round(bounds.max[2] - bounds.min[2]), height: round(bounds.max[1] - bounds.min[1]) },
      impostor: item.impostor,
      lods: {
        boundingSphere: { center: [0, 1, 2].map((axis) => round((bounds.min[axis]! + bounds.max[axis]!) / 2)), radius: round(radius) },
        levels: levels.map((level, index) => {
          const distance = distances[index];
          return { ...level, minScreenSize: distance ? Number((radius / (distance * tan)).toFixed(4)) : 0, referenceMaxDistance: distance ?? null };
        }),
      },
    };
  });
  const descriptor = {
    schema: WOODLAND_BUSHES_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", handedness: "right", origin: "footprint-base-center",
    collision: "Walk-through foliage: every piece declares `collision: \"none\"`. The consumer owns placement and any blocking volume.",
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
  const delivered = await ktx2Assets(root, WOODLAND_BUSHES_RELEASE, built.flatMap((item) => [item.asset, ...item.lods.map((lod) => lod.asset)]));
  const selections = built.flatMap((item, index) => [
    { key: item.key, variant: "default", ...(index === 0 ? { attachments: [{ name: WOODLAND_BUSHES_DESCRIPTOR_ATTACHMENT }] } : {}) },
    ...item.lods.map(({ variant }) => ({ key: item.key, variant })),
  ]);
  const packed = await exportKitBundle(root, {
    tarName: WOODLAND_BUSHES_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor, recipe,
    lineage: {
      recipe: {
        script: "adapters/blender/woodland_bushes.py", sha256: source.sha256, bush: { script: "adapters/blender/nature_bush.py", sha256: bush.sha256 },
        lod: { script: "adapters/blender/nature_lod.py", sha256: lodRecipe.sha256 }, blenderVersion: source.blenderVersion,
        impostor: { operation: "mesh.impostor.octahedral@1", script: "adapters/blender/lod_impostor.py", sha256: (await readBlenderRecipeSource("lod_impostor.py")).sha256 },
      },
      release: WOODLAND_BUSHES_RELEASE, descriptor: descriptorAsset, resolvedRecipeSha256: sha256Bytes(Buffer.from(canonicalJson(recipe))),
      observations: Object.fromEntries(built.flatMap((item) => [[item.key, item.observations], [`${item.key}#impostor`, item.lods.at(-1)!.observations]])),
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
