// The kit LOD policy (#960, kit-lod-chain-v1) for skinned creatures: the monsters (#971) and the sculpted wildlife (#968).
// LOD0 is the recipe's GLB with MikkTSpace tangents and COLOR_0, welded losslessly; lod1-lod3 are index-only levels over
// its own vertices at about 50, 25 and 10 % of its triangles, simplified by meshoptimizer with each vertex's skinned
// position in sampled clip poses as attributes (scripts/skinned-lod.ts, the Ranger pilot's route for skinned pieces), so
// every level keeps the skin, the clips and the textures exactly. Each level is imported, its silhouette is measured
// against LOD0 at the distance it takes over, and the finished chain is checked against the policy.
import { type Document, NodeIO } from "@gltf-transform/core";
import { MeshoptSimplifier } from "meshoptimizer";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { documentBounds, scaledLodDistances } from "../src/kit-bundle.js";
import { checkLodChain, checkLodChainDocuments, documentTriangles, lodChain, type LodLevelName } from "../src/kit-lod-policy.js";
import { measureLodSilhouettes } from "../src/kit-lod-silhouette.js";
import type { AssetRef } from "../src/operations.js";
import { withLightingAttributes } from "./baked-rock-kit.js";
import { readFloats, sampleClip, simplifierReady, simplifyIndexOnly, skinnedPositions, weldLossless, worldMatrices } from "./skinned-lod.js";

/** The index-only levels: about 50, 25 and 10 % of LOD0's triangles, each simplified from the level before. */
export const CREATURE_LOD_LEVELS = [{ level: "lod1", share: 0.5 }, { level: "lod2", share: 0.25 }, { level: "lod3", share: 0.1 }] as const;
/** Every variant a creature ships, LOD0 first. */
export const CREATURE_LOD_VARIANTS = ["default", ...CREATURE_LOD_LEVELS.map(({ level }) => level)] as const;
/** Where LOD0, lod1 and lod2 end for a piece up to 1 m across (metres at the 60 degree reference FOV, high tier), scaled
 * by the creature's widest side (scaledLodDistances); lod3 is drawn beyond. */
export const CREATURE_LOD_DISTANCES = [60, 120, 180] as const;
const LOD_WEIGHTS = { pose: 1, normal: 0.25, uv: 0.5 } as const;

/** A clip pose each vertex is weighed in when a level is simplified: the clip and its time in seconds, or its last frame. */
export type CreaturePose = { clip: string; at: number | "end" };
export type CreatureVariant = { level: LodLevelName; variant: string; bytes: Uint8Array; triangles: number; errorM?: number };

const skinnedNodes = (document: Document) => document.getRoot().listNodes().filter((node) => node.getMesh() && node.getSkin());

/**
 * The index-only levels of one creature's welded LOD0: each skinned primitive simplified toward each level's share of
 * LOD0, weighing every vertex's rest and posed positions, its normal and its UV, so collapses that would tear a bent
 * joint, a seam or a thrown limb cost error. Returns each level's indices per primitive and its triangle count.
 */
function simplifyLevels(document: Document, poses: readonly CreaturePose[]) {
  const clips = new Map(document.getRoot().listAnimations().map((animation) => [animation.getName(), animation]));
  const worlds = poses.map(({ clip, at }) => {
    const animation = clips.get(clip);
    if (!animation) throw new Error(`no clip '${clip}' to weigh the levels in`);
    return worldMatrices(document, sampleClip(animation, at === "end"
      ? Math.max(...animation.listSamplers().map((s) => s.getInput()!.getMax([])[0]!)) : at));
  });
  const rest = worldMatrices(document);
  const prims = skinnedNodes(document).flatMap((node) => node.getMesh()!.listPrimitives().map((primitive) => {
    const positions = skinnedPositions(node, primitive, rest);
    const streams = [
      ...worlds.map((world) => ({ data: skinnedPositions(node, primitive, world), size: 3, weight: LOD_WEIGHTS.pose })),
      { data: readFloats(primitive.getAttribute("NORMAL")!), size: 3, weight: LOD_WEIGHTS.normal },
      { data: readFloats(primitive.getAttribute("TEXCOORD_0")!), size: 2, weight: LOD_WEIGHTS.uv },
    ];
    const stride = streams.reduce((sum, stream) => sum + stream.size, 0);
    const count = positions.length / 3, attributes = new Float32Array(count * stride);
    for (let v = 0; v < count; v += 1) {
      let offset = v * stride;
      for (const stream of streams) for (let k = 0; k < stream.size; k += 1) attributes[offset++] = stream.data[v * stream.size + k]!;
    }
    return { lod0: Uint32Array.from(primitive.getIndices()!.getArray()!), positions, attributes,
      weights: streams.flatMap((stream) => new Array(stream.size).fill(stream.weight)) };
  }));
  const levels: { level: LodLevelName; indices: Uint32Array[]; triangles: number; errorM: number }[] = [];
  for (const [l, { level, share }] of CREATURE_LOD_LEVELS.entries()) {
    const previous = l ? levels[l - 1]!.indices : prims.map((prim) => prim.lod0);
    const results = prims.map((prim, i) => {
      const target = Math.min((prim.lod0.length / 3) * share, previous[i]!.length / 3 / 2);
      const input = { positions: prim.positions, attributes: prim.attributes, weights: prim.weights, lock: null, lockBorder: false, prune: false };
      const result = simplifyIndexOnly(previous[i]!, input, target, 0.5);
      if (result.triangles <= target * 1.05) return result;
      // The UV seams of a many-island atlas stop the topology-preserving pass short of the far levels' share; let it
      // collapse across them there (the texture smears a little at a seam, far away), still over LOD0's vertices.
      // Small loose pieces (teeth, claws, bristles) may go only when that is what it takes.
      for (const flags of [["ErrorAbsolute", "Permissive"], ["ErrorAbsolute", "Permissive", "Prune"]] as const) {
        const [indices, error] = MeshoptSimplifier.simplifyWithAttributes(previous[i]!, input.positions, 3, input.attributes,
          input.weights.length, input.weights, null, Math.max(1, Math.floor(target)) * 3, 0.5, [...flags]);
        if (indices.length / 3 <= target * 1.05 || flags.length === 3) return { indices, triangles: indices.length / 3, errorM: error, limitedBy: "ratio" as const };
      }
      throw new Error("unreachable");
    });
    levels.push({ level, indices: results.map((result) => result.indices), triangles: results.reduce((sum, result) => sum + result.triangles, 0),
      errorM: Math.max(...results.map((result) => result.errorM)) });
  }
  return levels;
}

/**
 * One creature's variants (LOD0 as `default`, then lod1-lod3) from its imported GLB, each imported by `importGlb`, with the
 * measured, policy-checked chain. `workspace` holds the silhouette measurement; `joints` is the rig's joint count.
 */
export async function creatureLods(root: string, source: AssetRef, { key, poses, joints, workspace, importGlb }: {
  key: string; poses: readonly CreaturePose[]; joints: number; workspace: string; importGlb: (stored: AssetRef) => Promise<AssetRef>;
}) {
  await simplifierReady();
  const io = new NodeIO();
  const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, source)));
  // MikkTSpace tangents for the normal map and COLOR_0 (docs/kit-standard.md#known-traps), then a lossless weld so the
  // levels can collapse across glTF's split vertices.
  await withLightingAttributes(document);
  await weldLossless(document);
  const lod0 = await io.writeBinary(document);
  const variants: CreatureVariant[] = [{ level: "lod0", variant: "default", bytes: lod0, triangles: documentTriangles(document) }];
  for (const level of simplifyLevels(document, poses)) {
    const copy = await io.readBinary(lod0);
    const primitives = skinnedNodes(copy).flatMap((node) => node.getMesh()!.listPrimitives());
    if (primitives.length !== level.indices.length) throw new Error(`${key}: level document lost a primitive`);
    primitives.forEach((primitive, i) => primitive.getIndices()!.setArray(level.indices[i]!));
    variants.push({ level: level.level, variant: level.level, bytes: await io.writeBinary(copy), triangles: level.triangles, errorM: level.errorM });
  }
  const assets: AssetRef[] = [];
  const documents: Record<string, Document> = {};
  for (const variant of variants) {
    const stored = (await storeAssetObject(root, { bytes: variant.bytes, kind: "mesh", mediaType: "model/gltf-binary" })).asset;
    const imported = await importGlb(stored);
    assets.push(imported);
    documents[variant.variant] = await io.readBinary(new Uint8Array(await resolveAssetObject(root, imported)));
  }
  const bounds = documentBounds(documents.default!);
  const distances = scaledLodDistances(CREATURE_LOD_DISTANCES, bounds);
  const unmeasured = lodChain({
    bounds, coverage: "solid",
    levels: variants.map(({ level, variant, triangles }, index) => ({ level, variant, triangles, distance: distances[index] ?? null })),
    rig: { joints, sockets: [], clips: document.getRoot().listAnimations().map((animation) => animation.getName()).sort() },
  });
  const { chain, observations: silhouette } = await measureLodSilhouettes(unmeasured,
    Object.fromEntries(variants.map(({ variant, bytes }) => [variant, bytes])), { workspace, assetId: key });
  const problems = [...checkLodChain(chain, { impostor: "forbidden" }), ...checkLodChainDocuments(chain, documents)];
  if (problems.length) throw new Error(`${key}: the LOD chain misses the policy (docs/levels-of-detail.md#kit-lod-policy):\n${problems.join("\n")}`);
  return { variants, assets, document: documents.default!, bounds, chain, silhouette };
}
