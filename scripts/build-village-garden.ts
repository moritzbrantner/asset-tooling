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
import { IMPOSTOR_LEVEL_RULE } from "../src/impostor.js";
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, round, runKitCli, triangles } from "../src/kit-bundle.js";
import { KIT_LOD_POLICY } from "../src/kit-lod-policy.js";
import { FITTED_VALIDATOR_WARNINGS, fittedChain, fittedHighToLow, importCatalogSources, lodsOf, type FittedKit, type FittedLevel } from "./fitted-kit.ts";
import type { AssetRef } from "../src/operations.js";
import { buildVillageOrchard, ORCHARD_DESCRIPTOR_FIELDS, ORCHARD_PIECES, orchardKey } from "./village-orchard.ts";
import { BED_PIECES, bedKey, buildVillageBeds, packWind } from "./village-beds.ts";

export { fitRunEdge, importCatalogSources } from "./fitted-kit.ts";

type Json = Record<string, any>;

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
/**
 * The yard props (adapters/blender/village_yard.py, `PIECES`), keyed `yard.<name>`: what worldgen's rules put in yards
 * and gardens (a woodpile and chopping block by the back wall, a handcart in a corner, a trough by a gate, a water butt
 * by the house, barrels, a haystack in a farm yard). The recipe builds with village_garden.py's atlases and members.
 */
export const GARDEN_YARD = ["yard.woodpile", "yard.chopping-block", "yard.barrel", "yard.water-butt", "yard.trough", "yard.handcart", "yard.haystack"] as const;
export type GardenYardPiece = (typeof GARDEN_YARD)[number];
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
export const GARDEN_TRIANGLE_BUDGET: Record<string, number> = {
  "fence-rail": 400, "fence-wattle": 1200, "fence-picket": 600, "wall-dry": 1000,
  // Yard props, one or a few to a yard: the kit standard's small-prop guide (2,000) at most (`TRIANGLE_BUDGET` in village_yard.py).
  "yard.woodpile": 1800, "yard.chopping-block": 400, "yard.barrel": 900, "yard.water-butt": 1000, "yard.trough": 500, "yard.handcart": 1600,
  "yard.haystack": 600,
};
/** A piece's full-detail ceiling: a boundary's by its family, a yard prop's by its key. */
export const gardenTriangleBudget = (piece: string) => GARDEN_TRIANGLE_BUDGET[piece.startsWith("yard.") ? piece : piece.split(".")[0]!]!;
/** The kit LOD policy (#960): lod1..lod3 collapsed to about 50, 25 and 10 % of LOD0; where LOD0..lod2 end, scaled with the piece's size. */
export const GARDEN_LOD_CHAIN = { ratios: [0.5, 0.25, 0.1], distances: [60, 180, 400] } as const;
/** With this set to a directory, the build writes every level before the KTX2 pass there (PNG textures), for review. */
export const GARDEN_REVIEW_ENV = "ASSET_TOOLING_GARDEN_REVIEW";
/** The garden's choices for the shared fitted-kit steps (scripts/fitted-kit.ts). */
export const GARDEN_FITTED: FittedKit = {
  keyPrefix: GARDEN_KEY_PREFIX, materials: GARDEN_MATERIALS,
  detail: (piece) => GARDEN_DETAIL[piece.startsWith("wall-") ? "stone" : "timber"], lodChain: GARDEN_LOD_CHAIN,
};
const VALIDATOR_WARNINGS = FITTED_VALIDATOR_WARNINGS;
type Level = FittedLevel;

/**
 * One piece and level of the recipe. A yard prop (`yard.<name>`) runs village_yard.py with village_garden.py as its
 * `garden` input (`yardSha256` is village_yard.py's SHA-256 and `scriptSha256` the garden's).
 */
export function createGardenSpec({ piece, level, scriptSha256, commonSha256, sourceSha256, blenderVersion, yardSha256 }: {
  piece: GardenBoundary | GardenYardPiece; level: number | "source"; scriptSha256: string; commonSha256: string; sourceSha256: Record<keyof typeof GARDEN_SOURCES, string>;
  blenderVersion: string; yardSha256?: string;
}) {
  const yard = piece.startsWith("yard.");
  if (yard && !yardSha256) throw new Error(`${piece}: a yard prop's spec needs village_yard.py's SHA-256`);
  return blenderScriptSpec({
    assetId: gardenKey(piece),
    inputs: {
      ...(yard ? { script: { path: "village_yard.py", sha256: yardSha256! }, garden: { path: "village_garden.py", sha256: scriptSha256 } }
        : { script: { path: "village_garden.py", sha256: scriptSha256 } }),
      common: { path: "kit_common.py", sha256: commonSha256 },
      ...Object.fromEntries(Object.entries(SOURCE_FILES).map(([name, file]) => [name, { path: file, sha256: sourceSha256[name as keyof typeof GARDEN_SOURCES] }])),
    },
    blenderVersion, arguments: { schemaVersion: 1, piece: yard ? piece.slice("yard.".length) : piece, level }, output: "piece.glb",
  });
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

export interface GardenBuildOptions { outDir: string; log?: (line: string) => void; only?: readonly string[] }

export async function buildVillageGarden({ outDir, log = () => {}, only }: GardenBuildOptions) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const wanted = (key: string) => !only || only.includes(key);
  const recipe = await readBlenderRecipeSource("village_garden.py");
  const yardRecipe = await readBlenderRecipeSource("village_yard.py");
  const common = await readBlenderRecipeSource("kit_common.py");
  const sources = await importCatalogSources(root, GARDEN_SOURCES);
  const sourceSha256 = Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, sha256Bytes(source.bytes)])) as Record<keyof typeof GARDEN_SOURCES, string>;
  const files = {
    "village_garden.py": recipe.bytes, "village_yard.py": yardRecipe.bytes, "kit_common.py": common.bytes,
    ...Object.fromEntries(Object.entries(SOURCE_FILES).map(([name, file]) => [file, sources[name as keyof typeof GARDEN_SOURCES].bytes])),
  };
  const spec = (piece: GardenBoundary | GardenYardPiece, level: number | "source") => createGardenSpec({
    piece, level, scriptSha256: recipe.sha256, commonSha256: common.sha256, sourceSha256, blenderVersion: recipe.blenderVersion, yardSha256: yardRecipe.sha256,
  });
  const reviewDirectory = process.env[HIGH_TO_LOW_REVIEW_ENV];
  const built: { key: string; levels: Level[]; entry: Json }[] = [];
  const chainProblems: string[] = [];
  for (const piece of [...GARDEN_BOUNDARIES, ...GARDEN_YARD]) {
    const key = gardenKey(piece);
    if (!wanted(key)) continue;
    log(`generate ${piece}`);
    const lod0 = await buildKitPart(root, { workspace: path.join(root, "pieces", `${piece}.default`), files, spec: spec(piece, 0), allowedValidatorWarnings: VALIDATOR_WARNINGS });
    const observations = lod0.observations as Json;
    const budget = gardenTriangleBudget(piece);
    if (triangles(lod0.document) > budget) throw new Error(`${key}: ${triangles(lod0.document)} triangles at full detail, over its budget of ${budget}`);
    const { glb: sourceGlb } = await runBlenderRecipe(root, { workspace: path.join(root, "pieces", `${piece}.source`), files, spec: spec(piece, "source") });
    const { levels, entry: highToLow, review } = await fittedHighToLow(GARDEN_FITTED, root, piece, lod0, sourceGlb, log);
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
    const { levels: chained, chain, problems, exempt } = await fittedChain(GARDEN_FITTED, root, key, levels[0]!, levels.slice(1), coarse);
    chainProblems.push(...problems.map((problem) => `${key}: ${problem}`));
    const bounds = documentBounds(chained[0]!.document);
    built.push({
      key, levels: chained,
      entry: {
        key, ...(observations.placement
          ? { family: "yard", role: piece.slice("yard.".length), placement: observations.placement, ...(observations.run ? { run: observations.run } : {}) }
          : { family: observations.run.family, role: observations.run.role, run: observations.run }),
        triangles: triangles(chained[0]!.document), bounds,
        footprint: { width: round(bounds.max[0] - bounds.min[0]), depth: round(bounds.max[2] - bounds.min[2]), height: round(bounds.max[1]) },
        collisionProxies: observations.collisionProxies, lods: lodsOf(chain),
        ...(exempt === undefined ? { lodChain: chain } : {
          lodChainExemption: {
            reason: `Thin members: at its switch (${chain.levels.at(-1)!.silhouette!.pixels} px across) each bar, pale, sail or spoke, or each gap between a rick's logs, is under a pixel wide, and the far level's silhouette measures IoU ${exempt} against LOD0, under the policy's 0.9 floor for solid pieces; a collapse of LOD0 measures no better. The levels keep the policy's shares and halving.`,
            silhouettes: chain.levels.filter((level) => level.silhouette).map((level) => ({ variant: level.variant, ...level.silhouette })),
          },
        }),
        highToLow: { ...highToLow, levels: chained.filter((level) => !level.document.getRoot().listMaterials().some((material) => (GARDEN_MATERIALS as readonly string[]).includes(material.getName()))).map((level) => level.variant) },
      },
    });
  }

  const orchard = ORCHARD_PIECES.some((piece) => wanted(orchardKey(piece)))
    ? await buildVillageOrchard(root, { log, only: ORCHARD_PIECES.filter((piece) => wanted(orchardKey(piece))) }) : undefined;

  const beds = BED_PIECES.some((piece) => wanted(bedKey(piece)))
    ? await buildVillageBeds(root, {
      log, only: BED_PIECES.filter((piece) => wanted(bedKey(piece))), garden: recipe, common, wood: { bytes: sources.wood.bytes, sha256: sourceSha256.wood },
    }) : undefined;

  log("measure the descriptor");
  const assets = [...built.map((item) => item.entry), ...(orchard?.entries ?? []), ...(beds?.entries ?? [])];
  const descriptor = {
    schema: GARDEN_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", handedness: "right", facing: "+Z",
    origin: "Boundaries: the pivot, on the ground on the run's centre line, the run along +X (a corner's pivot is its centre). Fruit trees: the trunk's foot on the ground. Yard props, beds and crops: the ground under the piece's centre (the woodpile's pivot end, its run along +X), the front +Z; each entry's `placement` gives the rule worldgen places it by. A bed stretches by its `stretch` and names its `soil` (the soil's height and inset from the edge); a crop row runs along +X (`row`) and stands on a bed's soil.",
    runs: GARDEN_RUN_RULE,
    collision: "Boundaries and yard props carry `collisionProxies` boxes (tag `solid`) in the piece's frame: posts and panels, wall bodies and piers, a closed gate's leaf, each prop's body. Fruit trees carry `collisionMesh` round the trunk; crowns are walk-through. A raised bed's boards carry boxes; a dug bed and every crop are walk-through (`collision: \"none\"`).",
    scatter: "Crops are walk-through card scatter (the kit standard's scatter exception): `default` to 40 m, `lod1` to 60 m, and no instance is drawn farther than its entry's `maxDistance`. Their vertices carry `_WIND` (VEC4, normalized UNSIGNED_BYTE): x the bend weight, 0 at the foot rising to the tips, y the leaf flutter (1 on leaves), z a phase per plant, w 0 (render-engine `WindWeights::Attribute`).",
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
      ...Object.entries(beds?.sources ?? {}),
    ]),
    assets,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: GARDEN_DESCRIPTOR_ATTACHMENT, mediaType: "application/json" })).asset;

  const parts = [...built.flatMap((item) => item.levels.map((level) => ({ key: item.key, variant: level.variant, asset: level.asset }))), ...(orchard?.parts ?? []), ...(beds?.parts ?? [])];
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
  // The crops' wind is packed to its contract (normalized bytes); the orchard packs its own streams.
  const delivered = await ktx2Assets(root, GARDEN_RELEASE, parts.map((part) => part.asset), (document) => { orchard?.prepare(document); packWind(document); });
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
        script: "adapters/blender/village_garden.py", sha256: recipe.sha256, yard: { script: "adapters/blender/village_yard.py", sha256: yardRecipe.sha256 }, common: { script: "adapters/blender/kit_common.py", sha256: common.sha256 },
        blenderVersion: recipe.blenderVersion, highToLow: HIGH_TO_LOW_RECIPE, ...(orchard ? { orchard: orchard.lineage } : {}), ...(beds ? { beds: beds.lineage } : {}),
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
