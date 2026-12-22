// Build the settlement façades kit for worldgen's top-down building split (docs/settlement-facades.md, #1179):
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-settlement-facades.ts [--textures full|half] --out <directory> [--only <key,...>]
// The pieces are adapters/blender/settlement_facades.py, which builds with village_garden.py's atlases and members (a
// declared input) and a lime plaster regraded from Quaternius's Medieval Village MegaKit. Each piece is built high to low by the shared fitted-kit steps (scripts/fitted-kit.ts): the
// recipe's game mesh and source level, the source detailed (mesh.high-to-low.source@1), baked onto the game mesh in object
// space on TEXCOORD_1 (bake@1), lod1..lod3 collapsed from it (simplify@1) and, where a collapse loses the silhouette, the
// recipe's coarse level ending the chain. Every texture ships as KTX2. <directory> becomes the object-store root; the
// bundle is exported to <directory>/bundle and packed to <directory>/settlement-facades.kit.tar.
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
export const FACADES_RELEASE = "settlement-facades";
export const FACADES_TAR_NAME = "settlement-facades.kit.tar";
export const FACADES_KEY_PREFIX = "settlement-facades.kit";
export const FACADES_DESCRIPTOR_SCHEMA = "settlement-facades-descriptor-v1";
export const FACADES_DESCRIPTOR_ATTACHMENT = "settlement-facades-descriptor";
/** The recipe's atlas materials (the garden's atlases and the plaster under this kit's names). */
export const FACADES_MATERIALS = ["settlement-facades-timber", "settlement-facades-stone", "settlement-facades-plaster"] as const;
export const FACADES_FINISHES = ["plaster", "half-timber", "stone"] as const;
export const FACADES_ROLES = ["wall", "window", "door", "corner"] as const;
/** The recipe's pieces, in its order (`PIECES` in settlement_facades.py). */
export const FACADES_PIECES = [
  ...FACADES_FINISHES.flatMap((finish) => FACADES_ROLES.map((role) => `${finish}.${role}` as const)),
  "stone.plinth",
] as const;
export type FacadePiece = (typeof FACADES_PIECES)[number];
export const facadeKey = (piece: string) => `${FACADES_KEY_PREFIX}.${piece}`;
/** The catalogued CC0 sources the recipe reads, by its input name. */
export const FACADES_SOURCES = {
  wood: "poly-haven.old-planks-02-diff-2k-jpg",
  stone: "poly-haven.broken-wall-diff-2k-jpg",
  stoneHeight: "poly-haven.broken-wall-disp-2k-jpg",
  plaster: "quaternius.medieval-village-megakit-standard.t-plaster-basecolor-png",
} as const;
const SOURCE_FILES = { wood: "wood.jpg", stone: "stone.jpg", stoneHeight: "stone-height.jpg", plaster: "plaster.png" } as const;
/**
 * The detail mesh.high-to-low.source@1 adds over the recipe's source level (which already carries the render's trowel
 * undulation and the rubble's relief): plaster for the rendered and framed finishes, stone for the stone.
 */
export const FACADES_DETAIL: Record<"plaster" | "stone", HighToLowSourceParameters> = {
  plaster: { material: "plaster", seed: 1179, amplitude: 0.003, edge: 0.03 },
  stone: { material: "stone", seed: 1179, amplitude: 0.008, edge: 0.03 },
};
/** Full-detail triangle ceilings by role (the recipe enforces the same as `TRIANGLE_BUDGET`). */
export const FACADES_TRIANGLE_BUDGET: Record<string, number> = { wall: 900, window: 1600, door: 1600, corner: 1200, plinth: 900 };
/** The kit LOD policy (#960): lod1..lod3 at about 50, 25 and 10 % of LOD0. A façade is seen from the street. */
export const FACADES_LOD_CHAIN = { ratios: [0.5, 0.25, 0.1], distances: [40, 120, 300] } as const;
/** With this set to a directory, the build writes every level before the KTX2 pass there (PNG textures), for review. */
export const FACADES_REVIEW_ENV = "ASSET_TOOLING_FACADES_REVIEW";
const isStone = (piece: string) => piece.startsWith("stone.");
export const FACADES_FITTED: FittedKit = {
  keyPrefix: FACADES_KEY_PREFIX, materials: FACADES_MATERIALS,
  detail: (piece) => FACADES_DETAIL[isStone(piece) ? "stone" : "plaster"], lodChain: FACADES_LOD_CHAIN,
};

export function createFacadeSpec({ piece, level, scriptSha256, gardenSha256, commonSha256, sourceSha256, blenderVersion }: {
  piece: FacadePiece; level: number | "source"; scriptSha256: string; gardenSha256: string; commonSha256: string;
  sourceSha256: Record<keyof typeof FACADES_SOURCES, string>; blenderVersion: string;
}) {
  return blenderScriptSpec({
    assetId: facadeKey(piece),
    inputs: {
      script: { path: "settlement_facades.py", sha256: scriptSha256 },
      garden: { path: "village_garden.py", sha256: gardenSha256 }, common: { path: "kit_common.py", sha256: commonSha256 },
      ...Object.fromEntries(Object.entries(SOURCE_FILES).map(([name, file]) => [name, { path: file, sha256: sourceSha256[name as keyof typeof FACADES_SOURCES] }])),
    },
    blenderVersion, arguments: { schemaVersion: 1, piece, level }, output: "piece.glb",
  });
}

/** The descriptor's rule for filling worldgen's façade split (#1179; worldgen docs/settlements.md). */
export const FACADES_SPLIT_RULE = [
  "worldgen decides a building's footprint, floors and roof and splits each façade (one footprint edge, corner to corner) into floors and bays, as CGA's Subdiv and Repeat do (Müller et al. 2006). Every piece runs along +X from its pivot on the façade's outer plane (z = 0) at its floor's level (y = 0), +Z outside.",
  "A floor of one finish (`facade.finish`: plaster, half-timber or stone) along an edge of length E: an outer `corner` at each end (the one at the edge's start turned to face it: its pivot at the building's corner, its own -Z face then lies along the edge), and the bays between them filling E - 2 * corner length. Give the bays their nominal `facade.length`; scale all of them along +X by s = (E - 2c) / sum(nominal); keep s inside every bay's `stretch` range by adding or dropping `wall` bays (a wall tiles at 1 m). Windows and doors stretch by `mode: piers`: the opening and the shutters between `stretch.rigid` keep their size if you scale only the piers either side (split the scale there), or scale the whole piece within its range.",
  "Floors stack at multiples of the floor height: scale every piece of a floor along +Y by its height / `facade.floor`, inside `facade.floorStretch`. A ground floor's door sits on the street side; `entrance.point` is its threshold.",
  "`stone.plinth` runs under the ground floor along every façade, its top at the floor's level (its pivot y = 0 at the plinth's top, set at y = top below the floor): it reaches `foot` below and stands `proud` of the face; bury what lies below the ground. Scale it along +X to fill the edge like the bays.",
  "Collision proxies are boxes in the piece's frame through the wall's thickness (`facade.thickness`) behind the face: scale them with the piece. Openings stay clear; the building's interior and roof are the consumer's.",
].join(" ");

export interface FacadesBuildOptions { outDir: string; log?: (line: string) => void; only?: readonly string[] }

export async function buildSettlementFacades({ outDir, log = () => {}, only }: FacadesBuildOptions) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const wanted = (key: string) => !only || only.includes(key);
  const recipe = await readBlenderRecipeSource("settlement_facades.py");
  const garden = await readBlenderRecipeSource("village_garden.py");
  const common = await readBlenderRecipeSource("kit_common.py");
  const sources = await importCatalogSources(root, FACADES_SOURCES);
  const sourceSha256 = Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, sha256Bytes(source.bytes)])) as Record<keyof typeof FACADES_SOURCES, string>;
  const files = {
    "settlement_facades.py": recipe.bytes, "village_garden.py": garden.bytes, "kit_common.py": common.bytes,
    ...Object.fromEntries(Object.entries(SOURCE_FILES).map(([name, file]) => [file, sources[name as keyof typeof FACADES_SOURCES].bytes])),
  };
  const spec = (piece: FacadePiece, level: number | "source") => createFacadeSpec({
    piece, level, scriptSha256: recipe.sha256, gardenSha256: garden.sha256, commonSha256: common.sha256, sourceSha256, blenderVersion: recipe.blenderVersion,
  });
  const reviewDirectory = process.env[HIGH_TO_LOW_REVIEW_ENV];
  const built: { key: string; levels: FittedLevel[]; entry: Json }[] = [];
  const chainProblems: string[] = [];
  for (const piece of FACADES_PIECES) {
    const key = facadeKey(piece);
    if (!wanted(key)) continue;
    log(`generate ${piece}`);
    const lod0 = await buildKitPart(root, { workspace: path.join(root, "pieces", `${piece}.default`), files, spec: spec(piece, 0), allowedValidatorWarnings: FITTED_VALIDATOR_WARNINGS });
    const observations = lod0.observations as Json;
    if (triangles(lod0.document) > FACADES_TRIANGLE_BUDGET[piece.split(".")[1]!]) throw new Error(`${key}: ${triangles(lod0.document)} triangles at full detail, over its budget of ${FACADES_TRIANGLE_BUDGET[piece.split(".")[1]!]}`);
    const { glb: sourceGlb } = await runBlenderRecipe(root, { workspace: path.join(root, "pieces", `${piece}.source`), files, spec: spec(piece, "source") });
    const { levels, entry: highToLow, review } = await fittedHighToLow(FACADES_FITTED, root, piece, lod0, sourceGlb, log);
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
    const { levels: chained, chain, problems, exempt } = await fittedChain(FACADES_FITTED, root, key, levels[0]!, levels.slice(1), coarse);
    chainProblems.push(...problems.map((problem) => `${key}: ${problem}`));
    const bounds = documentBounds(chained[0]!.document);
    built.push({
      key, levels: chained,
      entry: {
        key, facade: observations.facade, snaps: observations.snaps, ...(observations.entrance ? { entrance: observations.entrance } : {}),
        triangles: triangles(chained[0]!.document), bounds,
        footprint: { width: round(bounds.max[0] - bounds.min[0]), depth: round(bounds.max[2] - bounds.min[2]), height: round(bounds.max[1] - bounds.min[1]) },
        collisionProxies: observations.collisionProxies, lods: lodsOf(chain),
        ...(exempt === undefined ? { lodChain: chain } : {
          lodChainExemption: {
            reason: `Thin members: at its switch (${chain.levels.at(-1)!.silhouette!.pixels} px across) the frame and shutter boards are each under a pixel wide, and the far level's silhouette measures IoU ${exempt} against LOD0, under the policy's 0.9 floor for solid pieces; a collapse of LOD0 measures no better. The levels keep the policy's shares and halving.`,
            silhouettes: chain.levels.filter((level) => level.silhouette).map((level) => ({ variant: level.variant, ...level.silhouette })),
          },
        }),
        highToLow: { ...highToLow, levels: chained.filter((level) => !level.document.getRoot().listMaterials().some((material) => (FACADES_MATERIALS as readonly string[]).includes(material.getName()))).map((level) => level.variant) },
      },
    });
  }

  log("measure the descriptor");
  const descriptor = {
    schema: FACADES_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", handedness: "right", era: "medieval",
    origin: "The pivot, on the façade's outer plane (z = 0) at its floor's level (y = 0), the façade along +X and outside towards +Z; a corner's pivot is the building's outer corner, its second face along -Z on x = 0.",
    split: FACADES_SPLIT_RULE,
    finishes: FACADES_FINISHES, roles: FACADES_ROLES,
    collision: "Every piece carries `collisionProxies` boxes (tag `solid`) in its frame through the wall's thickness behind the face; windows and doors keep their openings clear.",
    lodSelection: {
      metric: KIT_LOD_POLICY.metric, referenceFovYDegrees: KIT_LOD_POLICY.referenceFovYDegrees,
      rule: "Use the first level whose minScreenSize is at most the asset's projected bounding-sphere diameter divided by the viewport height (radius / (distance * tan(fovY / 2)), scaled by the instance scale). referenceMaxDistance is the distance in metres at which that level ends for an unscaled instance at referenceFovYDegrees.",
    },
    lodPolicy: KIT_LOD_POLICY,
    highToLow: {
      recipe: HIGH_TO_LOW_RECIPE,
      rule: "A piece's levels in `highToLow.levels` draw with `<atlas material>.<piece>`; a level after them is the recipe's own coarse level on the plain atlas material (settlement-facades-timber, settlement-facades-stone, settlement-facades-plaster), with no maps. The baked levels' material has the kit's atlas on TEXCOORD_0 (base colour times COLOR_0) and the maps baked from its detailed source on TEXCOORD_1: normalTexture (texCoord 1) in object space (extras.normalMapSpace \"object\": the mesh's local normal x 0.5 + 0.5, linear, glTF's +Y-up frame; render-engine NormalMapSpace::Object with UvChannel::Uv1, three-lighting normalMapSpace 'object' and normalMapChannel 'uv1') and occlusionTexture (texCoord 1). Every level shares the one bake and carries no tangents.",
    },
    sources: Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, { id: source.id, license: source.license, url: source.url }])),
    assets: built.map((item) => item.entry),
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: FACADES_DESCRIPTOR_ATTACHMENT, mediaType: "application/json" })).asset;

  const parts = built.flatMap((item) => item.levels.map((level) => ({ key: item.key, variant: level.variant, asset: level.asset })));
  const reviewGlbs = process.env[FACADES_REVIEW_ENV];
  if (reviewGlbs) {
    log(`write the levels with PNG textures to ${reviewGlbs}`);
    await mkdir(reviewGlbs, { recursive: true });
    for (const part of parts) await writeFile(path.join(reviewGlbs, `${part.key}.${part.variant}.glb`), new Uint8Array(await resolveAssetObject(root, part.asset)));
    await writeFile(path.join(reviewGlbs, "descriptor.json"), `${JSON.stringify(descriptor, null, 2)}\n`);
  }
  if (chainProblems.length) throw new Error(`the LOD chains miss the policy (docs/levels-of-detail.md#kit-lod-policy):\n${chainProblems.join("\n")}`);
  log("encode every texture as KTX2 (ktx create)");
  const delivered = await ktx2Assets(root, FACADES_RELEASE, parts.map((part) => part.asset));
  const selections = parts.map((part, index) => ({ key: part.key, variant: part.variant, ...(index === 0 ? { attachments: [{ name: FACADES_DESCRIPTOR_ATTACHMENT }] } : {}) }));
  const packed = await exportKitBundle(root, {
    tarName: FACADES_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor,
    documents: Object.fromEntries(built.map((item) => [item.key, item.levels[0]!.document])),
    lineage: {
      recipe: {
        script: "adapters/blender/settlement_facades.py", sha256: recipe.sha256,
        garden: { script: "adapters/blender/village_garden.py", sha256: garden.sha256 }, common: { script: "adapters/blender/kit_common.py", sha256: common.sha256 },
        blenderVersion: recipe.blenderVersion, highToLow: HIGH_TO_LOW_RECIPE,
      },
      sources: Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, { id: source.id, license: source.license, asset: source.asset }])),
      release: FACADES_RELEASE, descriptor: descriptorAsset,
    },
  };
}

if (import.meta.main) {
  const at = process.argv.indexOf("--only", 2);
  const only = at >= 0 ? process.argv.splice(at, 2)[1]!.split(",").map((key) => key.startsWith(FACADES_KEY_PREFIX) ? key : facadeKey(key)) : undefined;
  await runKitCli("scripts/build-settlement-facades.ts", FACADES_RELEASE, (options) => buildSettlementFacades({ ...options, only }), { descriptorFile: true, extraUsage: " [--only <key,...>]" });
}
