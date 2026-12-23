// Build the Greyhaven settlement prop bundle (#369, docs/settlement-props.md) from the scripted Blender recipe
// adapters/blender/settlement_props.py, which reuses the Outpost kit recipe (adapters/blender/outpost.py)
// as its declared Python input `outpost`:
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-settlement-props.ts --out <directory>
// Each prop is one external.blender.script@1 run, imported through scene.import.gltf@2. The
// settlement-props-descriptor-v3 attachment combines the recipe's observations (proxies, nodes, composition)
// with bounds measured on the imported GLBs. <directory> becomes the object-store root; the bundle is exported
// to <directory>/bundle and packed to <directory>/settlement.props.tar.
import path from "node:path";
import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import type { Document } from "@gltf-transform/core";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { assetObjectPortablePath, storeAssetObject } from "../src/asset-store.js";
import { blenderScriptSpec, type BlenderSpecInput } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { sha256Bytes } from "../src/hash.js";
import { packSettlementRelease } from "../src/settlement-release-packing.js";
import { buildKitPart, byKey, exportKitBundle, ktx2Assets, kitEntry, runKitCli, takeKitRecipePath } from "../src/kit-bundle.js";
import { FENCE_VALIDATOR_WARNINGS, fenceLevels, fenceSources, SETTLEMENT_LOD_SELECTION } from "./settlement-fence.ts";
import { furnitureFields, isFurnitureProp, resolveFurnitureSettings, type FurnitureSettings } from "./settlement-furniture-settings.js";

export const SETTLEMENT_PROPS = [
  "stall", "cart", "crate", "barrel", "signpost", "lantern-post", "bench", "fence", "planter", "firewood", "footbridge",
  "bed", "table", "chair", "chest", "hearth",
  "barrel-group", "crate-stack", "grain-sacks", "wheelbarrow", "well", "fingerpost", "hay-bale", "haystack",
  "chopping-block", "washing-line", "flower-tub", "vegetable-bed", "kennel",
  "dresser", "settle", "rug", "cooking-pot", "jar-shelf", "spinning-wheel", "cradle", "hall-table",
  "shrine", "standing-stone", "watchtower-ruin", "bridge-railing", "stall-awning",
  "bread-basket", "cheese-board", "fish-crate", "apple-crate", "hanging-meats", "cask-rack", "merchant-scale", "cloth-bolts",
  "pottery", "anvil", "grindstone", "cooper-barrel",
  "table-set", "candles", "candelabra", "inn-sign", "stool", "bar-counter", "log-stack", "wall-shield", "wall-trophy",
  "rowing-boat", "jetty", "fishing-nets",
  "banner-outpost", "banner-village", "pennant-outpost", "pennant-village", "bunting",
  "scarecrow", "weather-vane", "beehive-skeps", "water-trough", "feed-trough", "hen-coop", "plough",
  "watermill", "water-wheel", "windmill", "forge", "well-windlass",
  "spit-roast", "butter-churn", "loom", "potters-wheel", "hide-frame", "shop-sign-smith", "shop-sign-baker", "shop-sign-tailor",
  "smith-bench",
] as const;
export type SettlementProp = (typeof SETTLEMENT_PROPS)[number];
export type SettlementFamily = "market" | "street" | "dressing";
/** mmorpg#421's three families: work/market props, street furniture and architectural dressing; cottage furniture (mmorpg#843) is dressing. */
export const SETTLEMENT_FAMILY: Record<SettlementProp, SettlementFamily> = {
  stall: "market", cart: "market", crate: "market", barrel: "market",
  signpost: "street", "lantern-post": "street", bench: "street",
  fence: "dressing", planter: "dressing", firewood: "dressing", footbridge: "street",
  bed: "dressing", table: "dressing", chair: "dressing", chest: "dressing", hearth: "dressing",
  "barrel-group": "market", "crate-stack": "market", "grain-sacks": "market", wheelbarrow: "market",
  well: "street", fingerpost: "street", "hay-bale": "dressing", haystack: "dressing", "chopping-block": "dressing",
  "washing-line": "dressing", "flower-tub": "dressing", "vegetable-bed": "dressing", kennel: "dressing",
  dresser: "dressing", settle: "dressing", rug: "dressing", "cooking-pot": "dressing", "jar-shelf": "dressing",
  "spinning-wheel": "dressing", cradle: "dressing", "hall-table": "dressing",
  shrine: "street", "standing-stone": "street", "watchtower-ruin": "street", "bridge-railing": "street", "stall-awning": "market",
  "bread-basket": "market", "cheese-board": "market", "fish-crate": "market", "apple-crate": "market", "hanging-meats": "market",
  "cask-rack": "market", "merchant-scale": "market", "cloth-bolts": "market", pottery: "market",
  anvil: "dressing", grindstone: "dressing", "cooper-barrel": "dressing",
  "table-set": "dressing", candles: "dressing", candelabra: "dressing", "inn-sign": "street", stool: "dressing",
  "bar-counter": "dressing", "log-stack": "dressing", "wall-shield": "dressing", "wall-trophy": "dressing",
  "rowing-boat": "dressing", jetty: "street", "fishing-nets": "dressing",
  "banner-outpost": "street", "banner-village": "street", "pennant-outpost": "street", "pennant-village": "street", bunting: "street",
  scarecrow: "dressing", "weather-vane": "dressing", "beehive-skeps": "dressing", "water-trough": "dressing", "feed-trough": "dressing",
  "hen-coop": "dressing", plough: "dressing",
  watermill: "dressing", "water-wheel": "dressing", windmill: "dressing", forge: "dressing", "well-windlass": "dressing",
  "spit-roast": "dressing", "butter-churn": "dressing", loom: "dressing", "potters-wheel": "dressing", "hide-frame": "dressing",
  "shop-sign-smith": "street", "shop-sign-baker": "street", "shop-sign-tailor": "street",
  "smith-bench": "dressing",
};
export const SETTLEMENT_KEY_PREFIX = "settlement.props";
export const SETTLEMENT_VARIANT = "default";
/** The rolling release's descriptor: v3 adds the fence's `lods` and the `lodSelection` that reads them (#970). */
export const SETTLEMENT_DESCRIPTOR_SCHEMA = "settlement-props-descriptor-v3";
/** A selected-prop build's descriptor.json is one `$defs/asset` entry of v2, which adds the furniture table's `top`. */
export const SETTLEMENT_SELECTED_DESCRIPTOR_SCHEMA = "settlement-props-descriptor-v2";
export const SETTLEMENT_DESCRIPTOR_ATTACHMENT = "settlement-descriptor";
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const SETTLEMENT_RELEASE = "settlement-props";
export const SETTLEMENT_TAR_NAME = "settlement.props.tar";
/** Triangle ceilings per prop, for the Greyhaven camera (12 m, 0.42 rad pitch, 50 degree fov). */
export const SETTLEMENT_TRIANGLE_BUDGET: Record<SettlementProp, number> = {
  stall: 1400, cart: 1600, crate: 300, barrel: 500, signpost: 450, "lantern-post": 400, bench: 350,
  fence: 250, planter: 600, firewood: 1200, footbridge: 2400,
  bed: 650, table: 1450, chair: 750, chest: 250, hearth: 1800,
  "barrel-group": 900, "crate-stack": 750, "grain-sacks": 650, wheelbarrow: 600, well: 900, fingerpost: 350,
  "hay-bale": 200, haystack: 5700, "chopping-block": 600, "washing-line": 400, "flower-tub": 700, "vegetable-bed": 26000,
  kennel: 400, dresser: 850, settle: 400, rug: 350, "cooking-pot": 800, "jar-shelf": 900, "spinning-wheel": 600,
  cradle: 350, "hall-table": 900,
  shrine: 700, "standing-stone": 500, "watchtower-ruin": 700, "bridge-railing": 200, "stall-awning": 1200,
  "bread-basket": 500, "cheese-board": 350, "fish-crate": 1000, "apple-crate": 700, "hanging-meats": 750, "cask-rack": 1300,
  "merchant-scale": 550, "cloth-bolts": 700, pottery: 900, anvil: 400, grindstone: 600, "cooper-barrel": 500,
  "table-set": 1100, candles: 300, candelabra: 550, "inn-sign": 300, stool: 250, "bar-counter": 1000, "log-stack": 450,
  "wall-shield": 400, "wall-trophy": 400,
  "rowing-boat": 1000, jetty: 700, "fishing-nets": 1500,
  "banner-outpost": 550, "banner-village": 550, "pennant-outpost": 300, "pennant-village": 300, bunting: 700,
  scarecrow: 1000, "weather-vane": 800, "beehive-skeps": 1000, "water-trough": 350, "feed-trough": 250, "hen-coop": 550, plough: 750,
  watermill: 2500, "water-wheel": 1100, windmill: 2300, forge: 1300, "well-windlass": 1000,
  "spit-roast": 1200, "butter-churn": 500, loom: 1200, "potters-wheel": 1400, "hide-frame": 750,
  "shop-sign-smith": 600, "shop-sign-baker": 900, "shop-sign-tailor": 900,
  "smith-bench": 1000,
};
/** Selected furniture recipes can add more planks and joinery than the rolling release models. */
const SELECTED_TRIANGLE_BUDGET: Partial<Record<SettlementProp, number>> = { bench: 700, stool: 700 };
/** The named node-animation loops (#695, #699, #703), in seconds. They live in the props' glTF and the bundle manifest's observations; the
 * published descriptor schema keeps its fields. */
export const SETTLEMENT_CLIPS: Partial<Record<SettlementProp, Record<string, number>>> = {
  scarecrow: { Sway_Loop: 4 }, "weather-vane": { Turn_Loop: 8 },
  watermill: { Turn_Loop: 6 }, "water-wheel": { Turn_Loop: 6 }, windmill: { Turn_Loop: 8 }, forge: { Pump_Loop: 2 }, "well-windlass": { Crank_Loop: 3 },
  "spit-roast": { Turn_Loop: 5 }, "potters-wheel": { Spin_Loop: 1 },
  "shop-sign-smith": { Swing_Loop: 3 }, "shop-sign-baker": { Swing_Loop: 3 }, "shop-sign-tailor": { Swing_Loop: 3 },
};
/** Recipe observations copied into the descriptor when a prop declares them. */
const EXTRAS = ["stackTop", "sign", "light", "seat", "module"] as const;
const CROP_SEED = { type: "integer", minimum: 0, maximum: 0xffffffff, default: 1402 } as const;

export const settlementKey = (prop: SettlementProp) => `${SETTLEMENT_KEY_PREFIX}.${prop}`;

export function settlementPropCatalog() {
  return {
    schema: "settlement-prop-catalog-v1",
    assets: SETTLEMENT_PROPS.map((id) => ({
      id, key: settlementKey(id), label: id.replaceAll("-", " ").replace(/\b[a-z]/g, (letter) => letter.toUpperCase()),
      family: SETTLEMENT_FAMILY[id], triangleBudget: SELECTED_TRIANGLE_BUDGET[id] ?? SETTLEMENT_TRIANGLE_BUDGET[id],
      parameterSchema: isFurnitureProp(id)
        ? { type: "object", properties: furnitureFields(id), additionalProperties: false, "x-opt-in": true }
        : { type: "object", properties: id === "vegetable-bed" ? { cropSeed: CROP_SEED } : {}, additionalProperties: false },
    })),
  };
}

type SettlementSettings = { cropSeed?: number; furniture?: FurnitureSettings };

export function createSettlementAssetSpec({
  prop, scriptSha256, outpostSha256, commonSha256, blenderVersion, inputs = {}, ...settings
}: SettlementSettings & { prop: SettlementProp; scriptSha256: string; outpostSha256: string; commonSha256: string; blenderVersion: string;
  /** What this prop declares besides the shared sources: the fence's (`fenceSources`). */
  inputs?: Record<string, BlenderSpecInput> }) {
  return blenderScriptSpec({
    assetId: settlementKey(prop),
    inputs: { script: { path: "settlement_props.py", sha256: scriptSha256 }, outpost: { path: "outpost.py", sha256: outpostSha256 }, common: { path: "kit_common.py", sha256: commonSha256 }, ...inputs },
    blenderVersion, arguments: { schemaVersion: 1, prop, ...settings }, output: "settlement.glb",
  });
}

type Built = Awaited<ReturnType<typeof buildKitPart>> & { prop: SettlementProp };

async function buildSettlementParts(root: string, parts: readonly SettlementProp[], log: (line: string) => void,
  settings: SettlementSettings = {}, replay?: unknown) {
  await mkdir(root, { recursive: true });
  const source = await readBlenderRecipeSource("settlement_props.py");
  const outpost = await readBlenderRecipeSource("outpost.py");
  const common = await readBlenderRecipeSource("kit_common.py");
  const fence = parts.includes("fence") ? await fenceSources(root) : undefined;
  const built: Built[] = [];
  const recipe = {
    script: "adapters/blender/settlement_props.py", sha256: source.sha256, outpost: { script: "adapters/blender/outpost.py", sha256: outpost.sha256 },
    common: { script: "adapters/blender/kit_common.py", sha256: common.sha256 }, ...(fence ? { fence: fence.recipe } : {}), blenderVersion: source.blenderVersion,
  };
  const selection = { schema: "settlement-prop-recipe-v1", prop: parts[0], ...settings, source: recipe };
  if (replay !== undefined && !isDeepStrictEqual(replay, selection)) throw new Error("Settlement prop replay differs from these sources or parameters");
  for (const prop of parts) {
    log(`generate ${prop} (external.blender.script@1 settlement recipe, scene.import.gltf@2)`);
    const own = prop === "fence" ? fence : undefined;
    built.push({ prop, ...await buildKitPart(root, {
      workspace: path.join(root, "settlement", prop),
      files: { "settlement_props.py": source.bytes, "outpost.py": outpost.bytes, "kit_common.py": common.bytes, ...own?.files },
      spec: createSettlementAssetSpec({ prop, scriptSha256: source.sha256, outpostSha256: outpost.sha256, commonSha256: common.sha256, blenderVersion: source.blenderVersion, inputs: own?.inputs, ...settings }),
      allowedValidatorWarnings: own ? FENCE_VALIDATOR_WARNINGS : [],
    }) });
  }
  return { built, recipe, selection };
}

function settlementDescriptor(part: Built, includeTop = false) {
  return kitEntry({ key: settlementKey(part.prop), role: part.prop,
    fields: { family: SETTLEMENT_FAMILY[part.prop], parentName: `settlement.${part.prop}` },
    extras: includeTop ? [...EXTRAS, "top"] : EXTRAS, ...part });
}

export async function buildSelectedSettlementProp({ outDir, prop, cropSeed = prop === "vegetable-bed" ? CROP_SEED.default : undefined,
  furniture, log = () => {}, replay }: {
  outDir: string; prop: SettlementProp; cropSeed?: number; furniture?: unknown; log?: (line: string) => void; replay?: unknown;
}) {
  if (!SETTLEMENT_PROPS.includes(prop)) throw new Error("Unknown settlement prop");
  if (cropSeed !== undefined && (prop !== "vegetable-bed" || !Number.isSafeInteger(cropSeed) || cropSeed < CROP_SEED.minimum || cropSeed > CROP_SEED.maximum)) {
    throw new Error("Crop seed requires a vegetable bed and an unsigned 32-bit integer");
  }
  const settings: SettlementSettings = {};
  if (cropSeed !== undefined) settings.cropSeed = cropSeed;
  if (furniture !== undefined) settings.furniture = resolveFurnitureSettings(prop, furniture);
  const root = path.resolve(outDir);
  const { built, selection } = await buildSettlementParts(root, [prop], log, settings, replay);
  const part = built[0]!;
  const key = settlementKey(prop);
  const packed = await exportKitBundle(root, { tarName: key + ".tar", log, invocation: {
    parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: [{ key, variant: SETTLEMENT_VARIANT }] },
    inputs: { assets: await ktx2Assets(root, "settlement-props", [part.asset]) },
  } });
  const recipe = path.join(root, "recipe.json");
  await writeFile(recipe, JSON.stringify(selection, null, 2) + "\n");
  const descriptor = settlementDescriptor(part, settings.furniture !== undefined);
  return {
    ...packed, descriptor, lineage: { recipe: selection, prop: part.asset },
    recipe, receipt: part.generation.receiptPath,
    model: {
      path: path.join(root, assetObjectPortablePath(part.asset)), sha256: part.asset.sha256, byteLength: part.asset.byteLength,
      triangles: descriptor.triangles,
      materials: part.document.getRoot().listMaterials().map((material) => material.getName()).sort(),
    },
    generation: {
      executed: Number(part.generation.cache.status === "miss"), reused: Number(part.generation.cache.status === "hit"),
      cacheKey: part.generation.cache.key,
    },
    blenderVersion: selection.source.blenderVersion,
  };
}

async function selectedPropSummary(result: Awaited<ReturnType<typeof buildSelectedSettlementProp>>) {
  const root = path.dirname(result.tar);
  const { recipe, receipt, model, generation, blenderVersion } = result;
  const files = { recipe, receipt, descriptor: path.join(root, "descriptor.json"), lineage: path.join(root, "lineage.json") };
  const artifacts = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([name, file]) => {
    const bytes = await readFile(file);
    return [name, { sha256: sha256Bytes(bytes), byteLength: bytes.byteLength }];
  })));
  const git = spawnSync("git", ["rev-parse", "HEAD"], { cwd: path.resolve(import.meta.dir, ".."), encoding: "utf8" });
  return { ...files, descriptorSchema: SETTLEMENT_SELECTED_DESCRIPTOR_SCHEMA, artifacts, model, generation, blenderVersion, producerRevision: git.status === 0 ? git.stdout.trim() || null : null };
}

export async function buildSettlementProps({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  const { built, recipe } = await buildSettlementParts(root, SETTLEMENT_PROPS, log);
  const of = (prop: SettlementProp) => built.find((b) => b.prop === prop)!;

  const fence = await fenceLevels(root, settlementKey("fence"), of("fence"), log);
  if (fence.problems.length) throw new Error(`the fence's LOD chain misses the policy (docs/levels-of-detail.md#kit-lod-policy):\n${fence.problems.join("\n")}`);

  log("measure the settlement-props descriptor");
  const assets = built.map(part => ({ ...settlementDescriptor(part), ...(part.prop === "fence" ? { lods: fence.lods } : {}) })).sort(byKey);
  const descriptor = {
    schema: SETTLEMENT_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", facing: "+Z", handedness: "right", origin: "footprint-base-center",
    lodSelection: SETTLEMENT_LOD_SELECTION, assets, compositions: of("stall").observations.compositions,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "settlement-descriptor", mediaType: "application/json" })).asset;

  const levels = fence.levels.slice(1);
  const selections = [
    ...built.map((b) => ({
      key: settlementKey(b.prop), variant: SETTLEMENT_VARIANT,
      ...(b.prop === "stall" ? { attachments: [{ name: SETTLEMENT_DESCRIPTOR_ATTACHMENT }] } : {}),
    })),
    ...levels.map(({ variant }) => ({ key: settlementKey("fence"), variant })),
  ];
  const parts = [...built, ...levels.map(({ asset, document }) => ({ asset, document, observations: {} }))];
  const packed = await exportKitBundle(root, {
    tarName: SETTLEMENT_TAR_NAME, log,
    invocation: {
      parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections },
      inputs: { assets: await ktx2Assets(root, "settlement-props", await packSettlementRelease(root, parts)), attachments: [descriptorAsset] },
    },
  });
  return {
    ...packed, descriptor,
    documents: Object.fromEntries(built.map((b) => [b.prop, b.document])) as Record<SettlementProp, Document>,
    lineage: {
      recipe,
      release: SETTLEMENT_RELEASE, props: Object.fromEntries(built.map((b) => [b.prop, b.asset])), descriptor: descriptorAsset,
    },
  };
}

if (import.meta.main) {
  if (process.argv.length === 3 && process.argv[2] === "catalog") {
    console.log(JSON.stringify(settlementPropCatalog(), null, 2));
    process.exit(0);
  }
  const recipePath = takeKitRecipePath(process.argv);
  const replay = recipePath ? JSON.parse(await readFile(recipePath, "utf8")) : undefined;
  const selected = takeKitRecipePath(process.argv, "--prop") ?? replay?.prop;
  const rawSeed = takeKitRecipePath(process.argv, "--crop-seed");
  const rawFurniture = takeKitRecipePath(process.argv, "--settings");
  if (rawSeed !== undefined && !/^\d+$/.test(rawSeed)) throw new Error("Crop seed must be an unsigned integer");
  const cropSeed = rawSeed === undefined ? replay?.cropSeed : Number(rawSeed);
  const prop = SETTLEMENT_PROPS.find(candidate => candidate === selected);
  if (selected !== undefined && !prop) throw new Error("Unknown settlement prop: " + selected);
  if (!prop && (recipePath || rawSeed !== undefined || rawFurniture !== undefined)) throw new Error("Choose a prop for a configured or replayed build");
  const furniture: unknown = rawFurniture === undefined ? replay?.furniture : JSON.parse(rawFurniture);
  const script = "scripts/build-settlement-props.ts";
  const options = { descriptorFile: true, recipe: true, extraUsage: " [--prop <name>] [--crop-seed <integer>] [--settings <JSON>] | catalog" };
  if (prop) {
    await runKitCli(script, "settlement", options => buildSelectedSettlementProp({ ...options, prop, cropSeed, furniture, replay }),
      { ...options, summary: selectedPropSummary });
  } else {
    await runKitCli(script, "settlement", buildSettlementProps, options);
  }
}
