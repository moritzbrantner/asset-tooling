// Levels of detail for the redesigned boar and bear (#961) under the LOD-chain policy of #960: LOD0 as the recipe builds
// it, then lod1, lod2 and lod3 at about 50, 25 and 10 % of its triangles. Each level is an index-only simplification of
// LOD0 by the one skinned simplifier (scripts/skinned-lod.ts: meshoptimizer weighing every vertex's skinned position in
// poses sampled from the animal's own clips, its normal and its UV), then compacted to the vertices it keeps. So every
// level carries LOD0's skin weights, joints, materials, textures and every clip unchanged, and no level changes the rig
// and clips that a consumer's hurt and strike volumes follow.
import { Accessor, NodeIO, type Document, type Primitive } from "@gltf-transform/core";
import { compactPrimitive, prune } from "@gltf-transform/functions";
import { readFloats, sampleClip, simplifierReady, simplifyIndexOnly, skinnedPositions, weldLossless, worldMatrices } from "./skinned-lod.ts";

/** The animals that ship a chain. */
export const WILD_LOD_ANIMALS: readonly string[] = ["boar", "bear"];
/**
 * The levels after LOD0: the share of LOD0's triangles each aims at, the simplifier's error cap in metres (generous, so
 * the ratio decides), the screen-height fraction below which a consumer may switch to it (the animal's idle height over
 * the viewport's) and the hardware tiers (mmorpg #1469) it is meant for. LOD0 is for the high tier only.
 */
export const WILD_LOD_LEVELS = [
  { level: 1, variant: "lod1", ratio: 0.5, maxErrorM: 0.015, belowScreenHeight: 0.25, tiers: ["high", "mid"] },
  { level: 2, variant: "lod2", ratio: 0.25, maxErrorM: 0.06, belowScreenHeight: 0.1, tiers: ["high", "mid", "low"] },
  { level: 3, variant: "lod3", ratio: 0.1, maxErrorM: 0.2, belowScreenHeight: 0.04, tiers: ["high", "mid", "low"] },
] as const;
export const WILD_LOD0 = { level: 0, variant: "default", ratio: 1, tiers: ["high"] } as const;
/** Poses (clip, fraction of its length) whose skinned positions the simplifier weighs beside the rest pose. */
const POSES = [["Walk", 0.25], ["Run", 0.5], ["Attack_A", 0.5], ["Attack_B", 0.45], ["Death", 1], ["hit_knockback", 0.4], ["Eat", 0.3]] as const;
const WEIGHTS = { pose: 0.5, normal: 0.02, uv: 0.5 };

export type WildLodLevel = (typeof WILD_LOD_LEVELS)[number] & { bytes: Uint8Array; triangles: number; errorM: number };

function triangles(document: Document) {
  return document.getRoot().listMeshes().reduce((sum, mesh) => sum + mesh.listPrimitives().reduce((n, p) => n + p.getIndices()!.getCount() / 3, 0), 0);
}

function skinnedPrimitives(document: Document) {
  return document.getRoot().listNodes().filter((node) => node.getMesh() && node.getSkin())
    .flatMap((node) => node.getMesh()!.listPrimitives().map((primitive) => ({ node, primitive })));
}

/** LOD0's triangle count and its lod1..lod3 as self-contained GLBs, from the built LOD0 GLB. */
export async function wildLodLevels(glb: Uint8Array): Promise<{ lod0Triangles: number; levels: WildLodLevel[] }> {
  await simplifierReady();
  const io = new NodeIO();
  const source = await io.readBinary(glb);
  await weldLossless(source);
  const welded = await io.writeBinary(source);
  const rest = worldMatrices(source);
  const animations = new Map(source.getRoot().listAnimations().map((animation) => [animation.getName(), animation]));
  const poses = POSES.map(([clip, at]) => {
    const animation = animations.get(clip);
    if (!animation) throw new Error(`the LOD chain weighs clip ${clip}, which the model lacks`);
    const end = Math.max(...animation.listSamplers().map((sampler) => sampler.getInput()!.getMax([])[0]!));
    return worldMatrices(source, sampleClip(animation, end * at));
  });
  const inputs = skinnedPrimitives(source).map(({ node, primitive }) => {
    const positions = skinnedPositions(node, primitive, rest);
    const streams = [
      ...poses.map((world) => ({ data: skinnedPositions(node, primitive, world), size: 3, weight: WEIGHTS.pose })),
      { data: readFloats(primitive.getAttribute("NORMAL")!), size: 3, weight: WEIGHTS.normal },
      ...(primitive.getAttribute("TEXCOORD_0") ? [{ data: readFloats(primitive.getAttribute("TEXCOORD_0")!), size: 2, weight: WEIGHTS.uv }] : []),
    ];
    const stride = streams.reduce((sum, stream) => sum + stream.size, 0);
    const count = positions.length / 3;
    const attributes = new Float32Array(count * stride);
    for (let v = 0; v < count; v += 1) {
      let offset = v * stride;
      for (const stream of streams) for (let k = 0; k < stream.size; k += 1) attributes[offset++] = stream.data[v * stream.size + k]!;
    }
    return {
      lod0: Uint32Array.from(primitive.getIndices()!.getArray()!),
      input: { positions, attributes, weights: streams.flatMap((stream) => new Array(stream.size).fill(stream.weight)), lock: null, lockBorder: false, prune: false },
    };
  });
  const levels: WildLodLevel[] = [];
  for (const spec of WILD_LOD_LEVELS) {
    const document = await io.readBinary(welded);
    let errorM = 0;
    skinnedPrimitives(document).forEach(({ primitive }, i) => {
      const { lod0, input } = inputs[i]!;
      // From lod2 on, small closed pieces (dew claws, teeth) may go whole once they are within the error cap. A glTF
      // primitive cannot be empty, so where every piece of a primitive would go, the cap shrinks until the larger ones
      // stay, and at worst the primitive keeps its unpruned simplification.
      const target = Math.max(1, (lod0.length / 3) * spec.ratio);
      let result: ReturnType<typeof simplifyIndexOnly> | undefined;
      for (const cap of spec.level >= 2 ? [spec.maxErrorM, spec.maxErrorM / 4, spec.maxErrorM / 16] : []) {
        const pruned = simplifyIndexOnly(lod0, { ...input, prune: true }, target, cap);
        if (pruned.triangles > 0) {
          result = pruned;
          break;
        }
      }
      result ??= simplifyIndexOnly(lod0, input, target, spec.maxErrorM);
      errorM = Math.max(errorM, result.errorM);
      setIndices(document, primitive, result.indices);
      compactPrimitive(primitive);
    });
    await document.transform(prune());
    levels.push({ ...spec, bytes: await io.writeBinary(document), triangles: triangles(document), errorM: +errorM.toFixed(5) });
  }
  return { lod0Triangles: triangles(source), levels };
}

function setIndices(document: Document, primitive: Primitive, indices: Uint32Array) {
  const old = primitive.getIndices()!;
  const array = old.getComponentType() === Accessor.ComponentType.UNSIGNED_INT ? Uint32Array.from(indices) : Uint16Array.from(indices);
  primitive.setIndices(document.createAccessor().setType("SCALAR").setArray(array).setBuffer(document.getRoot().listBuffers()[0]!));
  old.dispose();
}
