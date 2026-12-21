// Build the settlement bridges kit for worldgen's road crossings (docs/settlement-bridges.md, #1181):
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-settlement-bridges.ts [--textures full|half] --out <directory> [--only <key,...>]
// The pieces are adapters/blender/settlement_bridges.py, which builds with village_garden.py's atlases, timber members and
// rubble (a declared input). Each piece is built high to low by the shared fitted-kit steps (scripts/fitted-kit.ts): the
// recipe's game mesh and source level, the source detailed (mesh.high-to-low.source@1), baked onto the game mesh in object
// space on TEXCOORD_1 (bake@1), lod1..lod3 collapsed from it (simplify@1) and, where a collapse loses the silhouette, the
// recipe's coarse level ending the chain. Every texture ships as KTX2. <directory> becomes the object-store root; the
// bundle is exported to <directory>/bundle and packed to <directory>/settlement-bridges.kit.tar.
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { runBlenderRecipe } from "../src/blender-recipe-run.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { sha256Bytes } from "../src/hash.js";
import { HIGH_TO_LOW_RECIPE, HIGH_TO_LOW_REVIEW_ENV, highToLowTriptych, type HighToLowSourceParameters } from "../src/high-to-low.js";
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, round, runKitCli, triangles } from "../src/kit-bundle.js";
import { KIT_LOD_POLICY } from "../src/kit-lod-policy.js";
import type { AssetRef } from "../src/operations.js";
import { FITTED_VALIDATOR_WARNINGS, fittedChain, fittedHighToLow, importCatalogSources, lodsOf, type FittedKit, type FittedLevel } from "./fitted-kit.ts";

type Json = Record<string, any>;

/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const BRIDGES_RELEASE = "settlement-bridges";
export const BRIDGES_TAR_NAME = "settlement-bridges.kit.tar";
export const BRIDGES_KEY_PREFIX = "settlement-bridges.kit";
export const BRIDGES_DESCRIPTOR_SCHEMA = "settlement-bridges-descriptor-v1";
export const BRIDGES_DESCRIPTOR_ATTACHMENT = "settlement-bridges-descriptor";
/** The recipe's atlas materials (the garden's atlases under this kit's names). */
export const BRIDGES_MATERIALS = ["settlement-bridges-timber", "settlement-bridges-stone"] as const;
/** The recipe's pieces, in its order (`PIECES` in settlement_bridges.py). */
export const BRIDGES_PIECES = [
  "stone-arch.arch", "stone-arch.abutment",
  "timber-beam.bay", "timber-beam.bent", "timber-beam.abutment",
] as const;
export type BridgePiece = (typeof BRIDGES_PIECES)[number];
export const bridgeKey = (piece: string) => `${BRIDGES_KEY_PREFIX}.${piece}`;
/** The catalogued CC0 sources the recipe reads (through the garden's atlases), by its input name. */
export const BRIDGES_SOURCES = {
  wood: "poly-haven.old-planks-02-diff-2k-jpg",
  stone: "poly-haven.broken-wall-diff-2k-jpg",
  stoneHeight: "poly-haven.broken-wall-disp-2k-jpg",
} as const;
const SOURCE_FILES = { wood: "wood.jpg", stone: "stone.jpg", stoneHeight: "stone-height.jpg" } as const;
/**
 * The detail mesh.high-to-low.source@1 adds over the recipe's source level. A bridge is many times a garden wall's area,
 * so its edges split to 2.5 to 3 cm rather than the garden's 1 to 1.2 (the bake's texel is about 1 cm either way).
 */
export const BRIDGES_DETAIL: Record<"timber" | "stone", HighToLowSourceParameters> = {
  timber: { material: "timber", seed: 1181, amplitude: 0.009, edge: 0.025 },  // weathered bridge timber: deep checks and grain
  stone: { material: "stone", seed: 1181, amplitude: 0.01, edge: 0.03 },
};
/** Full-detail triangle ceilings (the recipe enforces the same as `TRIANGLE_BUDGET`). */
export const BRIDGES_TRIANGLE_BUDGET: Record<BridgePiece, number> = {
  "stone-arch.arch": 4000, "stone-arch.abutment": 3500, "timber-beam.bay": 2600, "timber-beam.bent": 900, "timber-beam.abutment": 2600,
};
/** The kit LOD policy (#960): lod1..lod3 at about 50, 25 and 10 % of LOD0; where LOD0..lod2 end, scaled with the piece's size. */
export const BRIDGES_LOD_CHAIN = { ratios: [0.5, 0.25, 0.1], distances: [60, 180, 400] } as const;
/** With this set to a directory, the build writes every level before the KTX2 pass there (PNG textures), for review. */
export const BRIDGES_REVIEW_ENV = "ASSET_TOOLING_BRIDGES_REVIEW";
/** The stone pieces bake stone detail; the trestle's timber (its abutment's rubble too) timber detail. */
const isStone = (piece: string) => piece.startsWith("stone-arch.");
export const BRIDGES_FITTED: FittedKit = {
  keyPrefix: BRIDGES_KEY_PREFIX, materials: BRIDGES_MATERIALS,
  detail: (piece) => BRIDGES_DETAIL[isStone(piece) ? "stone" : "timber"], lodChain: BRIDGES_LOD_CHAIN,
};

export function createBridgeSpec({ piece, level, scriptSha256, gardenSha256, commonSha256, sourceSha256, blenderVersion }: {
  piece: BridgePiece; level: number | "source"; scriptSha256: string; gardenSha256: string; commonSha256: string;
  sourceSha256: Record<keyof typeof BRIDGES_SOURCES, string>; blenderVersion: string;
}) {
  return blenderScriptSpec({
    assetId: bridgeKey(piece),
    inputs: {
      script: { path: "settlement_bridges.py", sha256: scriptSha256 },
      garden: { path: "village_garden.py", sha256: gardenSha256 }, common: { path: "kit_common.py", sha256: commonSha256 },
      ...Object.fromEntries(Object.entries(SOURCE_FILES).map(([name, file]) => [name, { path: file, sha256: sourceSha256[name as keyof typeof BRIDGES_SOURCES] }])),
    },
    blenderVersion, arguments: { schemaVersion: 1, piece, level }, output: "piece.glb",
  });
}

/** The descriptor's rule for fitting a bridge to a crossing (worldgen#263). */
export const BRIDGES_SPAN_RULE = [
  "A bridge is a run of pieces along the road's centre line across the river. Every piece runs along +X from its pivot, its origin on the road's centre line at the deck's surface (y = 0); `run.length` is pivot to pivot.",
  "Given the water span W between the banks (the crossing's bank points A and B), the deck height at each bank and the road's heading: bays fill W. n = max(1, ceil(W / (length * stretch.max))) bays, each stretched along +X by s = W / (n * length); every stretch range spans 2 : 1, so s stays inside it for any W of at least stretch.min * length. Place bay k at A + k * W / n, +X towards B.",
  "An `abutment` stands on each bank outside W: at A with its pivot run.length back from A (its +X end meets the first bay), and at B turned round (+X pointing back across the river, its pivot run.length beyond B). The road meets each abutment's `road` snap at deck level.",
  "Stone arches own half a pier at each end, so bays meet at a pier centre. Timber bays own the bent at their pivot; place a `bent` at the last bay's far end.",
  "Slope: bays take y' = y + grade * x with grade = (deck height at B - deck height at A) / W, up to slope.maxGrade; a steeper crossing levels the deck at the higher bank. Abutments stay level at their bank's deck height. Piers, piles and abutments reach `foot` below the deck: bury what lies below the river bed or the bank in the terrain.",
  "Collision proxies are boxes in the piece's frame: scale them with the stretch, and under a shear turn each about +Z by atan(grade). The deck's box top is the walking surface (y = 0); the arches' openings stay clear.",
].join(" ");

export interface BridgesBuildOptions { outDir: string; log?: (line: string) => void; only?: readonly string[] }

export async function buildSettlementBridges({ outDir, log = () => {}, only }: BridgesBuildOptions) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const wanted = (key: string) => !only || only.includes(key);
  const recipe = await readBlenderRecipeSource("settlement_bridges.py");
  const garden = await readBlenderRecipeSource("village_garden.py");
  const common = await readBlenderRecipeSource("kit_common.py");
  const sources = await importCatalogSources(root, BRIDGES_SOURCES);
  const sourceSha256 = Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, sha256Bytes(source.bytes)])) as Record<keyof typeof BRIDGES_SOURCES, string>;
  const files = {
    "settlement_bridges.py": recipe.bytes, "village_garden.py": garden.bytes, "kit_common.py": common.bytes,
    ...Object.fromEntries(Object.entries(SOURCE_FILES).map(([name, file]) => [file, sources[name as keyof typeof BRIDGES_SOURCES].bytes])),
  };
  const spec = (piece: BridgePiece, level: number | "source") => createBridgeSpec({
    piece, level, scriptSha256: recipe.sha256, gardenSha256: garden.sha256, commonSha256: common.sha256, sourceSha256, blenderVersion: recipe.blenderVersion,
  });
  const reviewDirectory = process.env[HIGH_TO_LOW_REVIEW_ENV];
  const built: { key: string; levels: FittedLevel[]; entry: Json }[] = [];
  const chainProblems: string[] = [];
  for (const piece of BRIDGES_PIECES) {
    const key = bridgeKey(piece);
    if (!wanted(key)) continue;
    log(`generate ${piece}`);
    const lod0 = await buildKitPart(root, { workspace: path.join(root, "pieces", `${piece}.default`), files, spec: spec(piece, 0), allowedValidatorWarnings: FITTED_VALIDATOR_WARNINGS });
    const observations = lod0.observations as Json;
    if (triangles(lod0.document) > BRIDGES_TRIANGLE_BUDGET[piece]) throw new Error(`${key}: ${triangles(lod0.document)} triangles at full detail, over its budget of ${BRIDGES_TRIANGLE_BUDGET[piece]}`);
    const { glb: sourceGlb } = await runBlenderRecipe(root, { workspace: path.join(root, "pieces", `${piece}.source`), files, spec: spec(piece, "source") });
    const { levels, entry: highToLow, review } = await fittedHighToLow(BRIDGES_FITTED, root, piece, lod0, sourceGlb, log);
    if (reviewDirectory) {
      await mkdir(reviewDirectory, { recursive: true });
      const file = async (name: string, asset: AssetRef) => {
        const at = path.join(reviewDirectory, name);
        await writeFile(at, new Uint8Array(await resolveAssetObject(root, asset)));
        return at;
      };
      await highToLowTriptych({ out: reviewDirectory, name: key, source: await file(`${key}.source.glb`, review.source), game: await file(`${key}.glb`, review.game), log });
    }
    const coarse = async (): Promise<FittedLevel> => {
      log(`${piece}: the recipe's coarse level ends the chain`);
      const part = await buildKitPart(root, { workspace: path.join(root, "pieces", `${piece}.coarse`), files, spec: spec(piece, 2) });
      // The atlas exactly as LOD0 stores it.
      const atlas = new Map(lod0.document.getRoot().listTextures().map((texture) => [texture.getName(), texture.getImage()!]));
      for (const texture of part.document.getRoot().listTextures()) if (atlas.has(texture.getName())) texture.setImage(atlas.get(texture.getName())!);
      const asset = (await storeAssetObject(root, { bytes: await new NodeIO().writeBinary(part.document), kind: "scene", mediaType: "model/gltf-binary" })).asset;
      return { variant: "lod1", level: "lod1", asset, document: part.document };
    };
    const { levels: chained, chain, problems, exempt } = await fittedChain(BRIDGES_FITTED, root, key, levels[0]!, levels.slice(1), coarse);
    chainProblems.push(...problems.map((problem) => `${key}: ${problem}`));
    const bounds = documentBounds(chained[0]!.document);
    built.push({
      key, levels: chained,
      entry: {
        key, family: observations.run.family, role: observations.run.role, run: observations.run,
        triangles: triangles(chained[0]!.document), bounds,
        footprint: { width: round(bounds.max[0] - bounds.min[0]), depth: round(bounds.max[2] - bounds.min[2]), height: round(bounds.max[1] - bounds.min[1]) },
        collisionProxies: observations.collisionProxies, lods: lodsOf(chain),
        ...(exempt === undefined ? { lodChain: chain } : {
          lodChainExemption: {
            reason: `Thin members: at its switch (${chain.levels.at(-1)!.silhouette!.pixels} px across) the railing and piles are each under a pixel wide, and the far level's silhouette measures IoU ${exempt} against LOD0, under the policy's 0.9 floor for solid pieces; a collapse of LOD0 measures no better. The levels keep the policy's shares and halving.`,
            silhouettes: chain.levels.filter((level) => level.silhouette).map((level) => ({ variant: level.variant, ...level.silhouette })),
          },
        }),
        highToLow: { ...highToLow, levels: chained.filter((level) => !level.document.getRoot().listMaterials().some((material) => (BRIDGES_MATERIALS as readonly string[]).includes(material.getName()))).map((level) => level.variant) },
      },
    });
  }

  log("measure the descriptor");
  const descriptor = {
    schema: BRIDGES_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", handedness: "right", era: "medieval",
    origin: "The pivot, on the road's centre line at the deck's surface (y = 0), the road along +X; -Z and +Z are the river's two sides.",
    spans: BRIDGES_SPAN_RULE,
    collision: "Every piece carries `collisionProxies` boxes (tag `solid`) in its frame: the deck (its top the walking surface), parapets or railings, piers, bents and abutment bodies.",
    lodSelection: {
      metric: KIT_LOD_POLICY.metric, referenceFovYDegrees: KIT_LOD_POLICY.referenceFovYDegrees,
      rule: "Use the first level whose minScreenSize is at most the asset's projected bounding-sphere diameter divided by the viewport height (radius / (distance * tan(fovY / 2)), scaled by the instance scale). referenceMaxDistance is the distance in metres at which that level ends for an unscaled instance at referenceFovYDegrees.",
    },
    lodPolicy: KIT_LOD_POLICY,
    highToLow: {
      recipe: HIGH_TO_LOW_RECIPE,
      rule: "A piece's levels in `highToLow.levels` draw with `<atlas material>.<piece>`; a level after them is the recipe's own coarse level on the plain atlas material (settlement-bridges-timber, settlement-bridges-stone), with no maps. The baked levels' material has the kit's atlas on TEXCOORD_0 (base colour times COLOR_0) and the maps baked from its detailed source on TEXCOORD_1: normalTexture (texCoord 1) in object space (extras.normalMapSpace \"object\": the mesh's local normal x 0.5 + 0.5, linear, glTF's +Y-up frame; render-engine NormalMapSpace::Object with UvChannel::Uv1, three-lighting normalMapSpace 'object' and normalMapChannel 'uv1') and occlusionTexture (texCoord 1). Every level shares the one bake and carries no tangents.",
    },
    sources: Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, { id: source.id, license: source.license, url: source.url }])),
    assets: built.map((item) => item.entry),
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: BRIDGES_DESCRIPTOR_ATTACHMENT, mediaType: "application/json" })).asset;

  const parts = built.flatMap((item) => item.levels.map((level) => ({ key: item.key, variant: level.variant, asset: level.asset })));
  const reviewGlbs = process.env[BRIDGES_REVIEW_ENV];
  if (reviewGlbs) {
    log(`write the levels with PNG textures to ${reviewGlbs}`);
    await mkdir(reviewGlbs, { recursive: true });
    for (const part of parts) await writeFile(path.join(reviewGlbs, `${part.key}.${part.variant}.glb`), new Uint8Array(await resolveAssetObject(root, part.asset)));
    await writeFile(path.join(reviewGlbs, "descriptor.json"), `${JSON.stringify(descriptor, null, 2)}\n`);
  }
  if (chainProblems.length) throw new Error(`the LOD chains miss the policy (docs/levels-of-detail.md#kit-lod-policy):\n${chainProblems.join("\n")}`);
  log("encode every texture as KTX2 (ktx create)");
  const delivered = await ktx2Assets(root, BRIDGES_RELEASE, parts.map((part) => part.asset));
  const selections = parts.map((part, index) => ({ key: part.key, variant: part.variant, ...(index === 0 ? { attachments: [{ name: BRIDGES_DESCRIPTOR_ATTACHMENT }] } : {}) }));
  const packed = await exportKitBundle(root, {
    tarName: BRIDGES_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor,
    documents: Object.fromEntries(built.map((item) => [item.key, item.levels[0]!.document])),
    lineage: {
      recipe: {
        script: "adapters/blender/settlement_bridges.py", sha256: recipe.sha256,
        garden: { script: "adapters/blender/village_garden.py", sha256: garden.sha256 }, common: { script: "adapters/blender/kit_common.py", sha256: common.sha256 },
        blenderVersion: recipe.blenderVersion, highToLow: HIGH_TO_LOW_RECIPE,
      },
      sources: Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, { id: source.id, license: source.license, asset: source.asset }])),
      release: BRIDGES_RELEASE, descriptor: descriptorAsset,
    },
  };
}

if (import.meta.main) {
  const at = process.argv.indexOf("--only", 2);
  const only = at >= 0 ? process.argv.splice(at, 2)[1]!.split(",").map((key) => key.startsWith(BRIDGES_KEY_PREFIX) ? key : bridgeKey(key)) : undefined;
  await runKitCli("scripts/build-settlement-bridges.ts", BRIDGES_RELEASE, (options) => buildSettlementBridges({ ...options, only }), { descriptorFile: true, extraUsage: " [--only <key,...>]" });
}
