// Build the Greyhaven waterside masonry kit (docs/greyhaven-masonry.md) from the scripted recipe
// adapters/blender/greyhaven_masonry.py:
//   ASSET_TOOLING_BLENDER=<blender 5.2.2> bun scripts/build-greyhaven-masonry.ts [--textures full|half] --out <directory>
// Each piece's level is one external.blender.script@1 run (ASSET_TOOLING_JOBS at a time, default 3), imported through
// scene.import.gltf@2, all on one stone atlas. <directory> becomes the object-store root; the bundle is exported to
// <directory>/bundle and packed to <directory>/greyhaven-masonry.kit.tar. No game places the kit yet (mmorpg#1598).
import path from "node:path";
import { mkdir } from "node:fs/promises";
import pLimit from "p-limit";
import { NodeIO, type Document } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { storeAssetObject } from "../src/asset-store.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { sha256Bytes } from "../src/hash.js";
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, round, runKitCli, scaledLodDistances, triangles, type KitPart } from "../src/kit-bundle.js";
import type { AssetRef } from "../src/operations.js";
import { withLightingAttributes } from "./baked-rock-kit.ts";

const HEIGHTS = ["h10", "h15", "h20"] as const;
/** The recipe's pieces, in its order (`PIECES` in greyhaven_masonry.py). */
export const MASONRY_PIECES = [
  ...HEIGHTS.flatMap((h) => [`wall-2m-${h}`, `wall-1m-${h}`, `curve-outer-${h}`, `curve-inner-${h}`, `corner-outer-${h}`, `corner-inner-${h}`]),
  "cap-2m", "cap-1m",
  ...HEIGHTS.map((h) => `steps-${h}`), "landing",
  ...HEIGHTS.map((h) => `abutment-${h}`),
  "foundation-8x6", "foundation-6x7", "foundation-8x7", "plinth-2m", "plinth-1m", "plinth-corner",
  "boulder-1", "boulder-2", "boulder-3", "riffle-2m", "riffle-3m", "cascade-2m", "cascade-3m",
] as const;
export type MasonryPiece = (typeof MASONRY_PIECES)[number];
export const MASONRY_VARIANTS = ["default", "lod1", "lod2"] as const;
/** Pieces whose coarsest level would not halve the one before ship two levels (`LEVELS` in the recipe). */
export const MASONRY_TWO_LEVELS: readonly MasonryPiece[] = ["cap-2m", "cap-1m", "landing", "plinth-1m"];
export const masonryVariants = (piece: MasonryPiece) => MASONRY_VARIANTS.slice(0, MASONRY_TWO_LEVELS.includes(piece) ? 2 : 3);
export const MASONRY_KEY_PREFIX = "greyhaven-masonry.kit";
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const MASONRY_RELEASE = "greyhaven-masonry";
export const MASONRY_TAR_NAME = "greyhaven-masonry.kit.tar";
export const MASONRY_MATERIAL = "greyhaven-masonry";
export const MASONRY_DESCRIPTOR_SCHEMA = "greyhaven-masonry-descriptor-v1";
export const MASONRY_DESCRIPTOR_ATTACHMENT = "greyhaven-masonry-descriptor";
/** Full-detail triangle ceilings: the kit standard's modular guide, bed stones a little over its small-prop guide for the 3 m sill, and its hero guide for whole-house foundations. */
export const MASONRY_TRIANGLE_BUDGET = { modular: 1000, stones: 2200, foundation: 9000 } as const;
/** Where LOD0 and lod1 end for a piece up to 1 m across, in metres at the reference FOV; scaledLodDistances grows them. */
export const MASONRY_LOD_DISTANCES = [60, 180] as const;
const LOD_REFERENCE_FOV_Y = 60;
/** The recipe exports no tangents: withLightingAttributes adds them after the import. */
const VALIDATOR_WARNINGS = ["MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"];
/** Recipe observations copied into the descriptor when a piece declares them. */
const EXTRAS = ["family", "module", "sockets", "bury"] as const;

export const masonryKey = (piece: MasonryPiece) => `${MASONRY_KEY_PREFIX}.${piece}`;

export function createMasonrySpec({ piece, level, scriptSha256, commonSha256, blenderVersion }: {
  piece: MasonryPiece; level: number; scriptSha256: string; commonSha256: string; blenderVersion: string;
}) {
  return blenderScriptSpec({
    assetId: masonryKey(piece),
    inputs: { script: { path: "greyhaven_masonry.py", sha256: scriptSha256 }, common: { path: "kit_common.py", sha256: commonSha256 } },
    blenderVersion, arguments: { schemaVersion: 1, piece, level }, output: "masonry.glb",
  });
}

type Built = KitPart & { piece: MasonryPiece; variant: (typeof MASONRY_VARIANTS)[number] };

export async function buildGreyhavenMasonry({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const source = await readBlenderRecipeSource("greyhaven_masonry.py");
  const common = await readBlenderRecipeSource("kit_common.py");
  const pool = pLimit(process.env.ASSET_TOOLING_JOBS ? Number(process.env.ASSET_TOOLING_JOBS) : 3);
  const jobs = MASONRY_PIECES.flatMap((piece) => masonryVariants(piece).map((variant, level) => ({ piece, variant, level })));
  const built: Built[] = await Promise.all(jobs.map(({ piece, variant, level }) => pool(async () => {
    log(`generate ${piece} ${variant}`);
    return { piece, variant, ...await buildKitPart(root, {
      workspace: path.join(root, "pieces", `${piece}.${variant}`), allowedValidatorWarnings: VALIDATOR_WARNINGS,
      files: { "greyhaven_masonry.py": source.bytes, "kit_common.py": common.bytes },
      spec: createMasonrySpec({ piece, level, scriptSha256: source.sha256, commonSha256: common.sha256, blenderVersion: source.blenderVersion }),
    }) };
  })));

  log("add tangents");
  const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
  const finished: AssetRef[] = [];
  const atlas = new Map<string, string>();
  for (const part of built) {
    for (const texture of part.document.getRoot().listTextures()) {
      const sha = sha256Bytes(texture.getImage()!);
      const name = texture.getName();
      if ((atlas.get(name) ?? sha) !== sha) throw new Error(`${part.piece} ${part.variant}: texture '${name}' differs from the shared atlas`);
      atlas.set(name, sha);
    }
    await withLightingAttributes(part.document);
    finished.push((await storeAssetObject(root, { bytes: await io.writeBinary(part.document), kind: "scene", mediaType: "model/gltf-binary" })).asset);
  }

  log("measure the descriptor");
  const tan = Math.tan((LOD_REFERENCE_FOV_Y / 2) * Math.PI / 180);
  const assets = MASONRY_PIECES.map((piece) => {
    const levels = built.filter((part) => part.piece === piece);
    const { document, observations } = levels[0]!;
    const bounds = documentBounds(document);
    const radius = round(Math.hypot(...[0, 1, 2].map((k) => bounds.max[k]! - bounds.min[k]!)) / 2);
    const distances = scaledLodDistances(MASONRY_LOD_DISTANCES, bounds);
    const collision = observations.collisionProxies ? { collisionProxies: observations.collisionProxies }
      : observations.collisionMesh ? { collisionMesh: observations.collisionMesh } : { collision: observations.collision };
    const entry: Record<string, unknown> = {
      key: masonryKey(piece), role: piece, triangles: triangles(document), bounds,
      footprint: { width: round(bounds.max[0] - bounds.min[0]), depth: round(bounds.max[2] - bounds.min[2]), height: round(bounds.max[1] - bounds.min[1]) },
      ...collision,
      lods: {
        boundingSphere: { center: [0, 1, 2].map((k) => round((bounds.min[k]! + bounds.max[k]!) / 2)), radius },
        levels: levels.map((level, index) => {
          const distance = index < levels.length - 1 ? distances[index] : undefined;
          return { variant: level.variant, triangles: triangles(level.document), minScreenSize: distance ? round(Number((radius / (distance * tan)).toFixed(4))) : 0, referenceMaxDistance: distance ?? null };
        }),
      },
    };
    for (const extra of EXTRAS) if (observations[extra] !== undefined) entry[extra] = observations[extra];
    return entry;
  });
  const descriptor = {
    schema: MASONRY_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", facing: "+Z", handedness: "right",
    grid: { horizontal: 0.5, vertical: 0.25 },
    origin: "Walls, caps, steps and abutments: on the walkable top (y = 0, the bank) at the middle of the water face line, the water towards +Z. Foundations and plinths: on the house's ground line, the house's outer wall face on the origin. Landing: its top at the face line. Bed stones: on the bed.",
    placement: "Walls lean back 0.05 m per metre of height and run 0.3 m (`bury`) below the bed; the bank's ground meets their coping at y = 0. Pieces snap where their `socket.snap.*` nodes (in the GLB and in `sockets`) meet with the same yaw. `socket.attach.landing` on a flight takes the landing's origin; `socket.attach.bridge` is the abutment's face-line centre, the settlement props' footbridge running along its Z axis; `socket.attach.house` takes an Outpost house composition's origin. A flight's `module.cut` is the bank the game's terrain removes for it.",
    lodSelection: {
      metric: "projected-bounding-sphere-height-fraction", referenceFovYDegrees: LOD_REFERENCE_FOV_Y,
      rule: "Use the first level whose minScreenSize is at most the asset's projected bounding-sphere diameter divided by the viewport height (radius / (distance * tan(fovY / 2)), scaled by the instance scale). referenceMaxDistance is the distance in metres at which that level ends for an unscaled instance at referenceFovYDegrees.",
    },
    assets,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: MASONRY_DESCRIPTOR_ATTACHMENT, mediaType: "application/json" })).asset;

  log("encode the atlas as KTX2 (ktx create)");
  const delivered = await ktx2Assets(root, MASONRY_RELEASE, finished);
  const selections = built.map((part, index) => ({ key: masonryKey(part.piece), variant: part.variant, ...(index === 0 ? { attachments: [{ name: MASONRY_DESCRIPTOR_ATTACHMENT }] } : {}) }));
  const packed = await exportKitBundle(root, {
    tarName: MASONRY_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor,
    documents: Object.fromEntries(built.filter((part) => part.variant === "default").map((part) => [part.piece, part.document])) as Record<MasonryPiece, Document>,
    lineage: {
      recipe: { script: "adapters/blender/greyhaven_masonry.py", sha256: source.sha256, common: { script: "adapters/blender/kit_common.py", sha256: common.sha256 }, blenderVersion: source.blenderVersion },
      release: MASONRY_RELEASE, descriptor: descriptorAsset,
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-greyhaven-masonry.ts", MASONRY_RELEASE, buildGreyhavenMasonry, { descriptorFile: true });
