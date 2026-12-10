// The kit LOD policy (#960, docs/levels-of-detail.md#kit-lod-policy): what a kit descriptor's per-piece `lodChain`
// declares, sized for three hardware tiers, and the check that a declared chain meets the policy. Pure data and
// arithmetic: building the levels stays with each kit's recipes, and measuring the silhouettes with
// adapters/blender/lod_silhouette.py (src/kit-lod-silhouette.ts).
import type { Document } from "@gltf-transform/core";

export const KIT_LOD_CHAIN_SCHEMA = "kit-lod-chain-v1";
export const KIT_LOD_METRIC = "projected-bounding-sphere-height-fraction";
/** The vertical field of view (degrees) every `referenceMaxDistance` is computed for. */
export const KIT_LOD_CHAIN_FOV_Y = 60;

/**
 * The hardware tiers a chain is sized for (as in mmorpg #1469). A tier multiplies every level's `minScreenSize` by its
 * `minScreenSizeScale`, so it switches to coarser levels sooner, and draws only the levels that list it.
 */
export const LOD_TIERS = {
  high: { gpu: "NVIDIA GeForce RTX 3060 Ti", resolution: [1920, 1080], fps: 60, minScreenSizeScale: 1 },
  mid: { gpu: "NVIDIA GeForce GTX 1660-class", resolution: [1920, 1080], fps: 60, minScreenSizeScale: 1.5 },
  low: { gpu: "AMD Radeon 680M-class integrated", resolution: [1280, 720], fps: 30, minScreenSizeScale: 2 },
} as const;
export type LodTier = keyof typeof LOD_TIERS;
export const LOD_TIER_NAMES = Object.keys(LOD_TIERS) as LodTier[];

export type LodLevelName = "lod0" | "lod1" | "lod2" | "lod3" | "lod4" | "impostor";
/**
 * Each mesh level's share of LOD0's triangles: about 50, 25 and 10 %, accepted down to a quarter of that (a level
 * that low reads as a hull) and up to `max`. Every level also keeps at most half the triangles of the one before
 * (docs/kit-standard.md#geometry-and-lods). `lod4` is optional, for pieces drawn in crowds far away (the humanoid
 * pieces, #1002): a few percent of LOD0, sized by the piece's surface rather than its share.
 */
export const LOD_LEVEL_SHARES = {
  lod1: { target: 0.5, min: 0.125, max: 0.5 },
  lod2: { target: 0.25, min: 0.0625, max: 0.3 },
  lod3: { target: 0.1, min: 0.025, max: 0.125 },
  lod4: { target: 0.025, min: 0.002, max: 0.0625 },
} as const;
export const LOD_MESH_LEVELS = ["lod1", "lod2", "lod3", "lod4"] as const;
/** A level whose triangles are already at most this many needs no further mesh level. */
export const LOD_IRREDUCIBLE_TRIANGLES = 64;
/** An impostor (crossed picture planes or a billboard) for vegetation and small far props: the last level, this small. */
export const IMPOSTOR_MAX_TRIANGLES = 32;
/**
 * The silhouette at each switch: the level's coverage against LOD0's, as intersection over union, at the largest
 * pixel size any tier switches at (at least `minPixels`), from `views` ([yaw, pitch] degrees). Cut-out foliage trades
 * exact coverage for fewer, larger cards and smooth far shells by design, so it has a lower floor than solid pieces:
 * the reviewed Greyhaven bush and conifer shells (#449, #822) measure 0.69–0.76 at their switches. The floors catch a
 * broken level (a collapsed body, a wrong frame, a missing crown), not a visible but accepted change.
 */
export const LOD_SILHOUETTE = {
  minPixels: 24,
  views: [[20, 0], [80, 10], [140, 24]] as [number, number][],
  minIoU: { solid: 0.9, cutout: 0.65 },
} as const;
export type LodCoverage = keyof typeof LOD_SILHOUETTE.minIoU;

/** The descriptor's top-level `lodPolicy`: how a consumer reads every piece's `lodChain`. */
export const KIT_LOD_POLICY = {
  schema: KIT_LOD_CHAIN_SCHEMA,
  metric: KIT_LOD_METRIC,
  referenceFovYDegrees: KIT_LOD_CHAIN_FOV_Y,
  rule: "Per tier, walk the piece's lodChain levels that list the tier, finest first, and use the first whose minScreenSize times "
    + "the tier's minScreenSizeScale is at most the projected bounding-sphere diameter divided by the viewport height "
    + "(radius * instanceScale / (distance * tan(fovY / 2))). The last level has minScreenSize 0. referenceMaxDistance is where a "
    + "level ends for an unscaled instance at referenceFovYDegrees on the high tier.",
  tiers: LOD_TIERS,
} as const;

export type LodChainLevel = {
  level: LodLevelName;
  variant: string;
  triangles: number;
  /** triangles / LOD0's triangles, 4 decimals. */
  share: number;
  minScreenSize: number;
  referenceMaxDistance: number | null;
  tiers: LodTier[];
  /** Measured against LOD0 at this level's switch; absent on lod0. */
  silhouette?: { iou: number; pixels: number };
};
export type LodChain = {
  boundingSphere: { center: number[]; radius: number };
  coverage: LodCoverage;
  levels: LodChainLevel[];
  /** Skinned pieces: the skin, sockets and clips every level keeps exactly. */
  rig?: { joints: number; sockets: string[]; clips: string[] };
};

const tan = () => Math.tan((KIT_LOD_CHAIN_FOV_Y / 2) * Math.PI / 180);
const round4 = (value: number) => Number(value.toFixed(4));

/**
 * A piece's `lodChain` without silhouettes: the bounding sphere of `bounds` (its box centre and half diagonal, as the
 * nature and crag descriptors state it), each level's share and screen size from where it ends (`distance`, metres at
 * the reference FOV on the high tier; null for the last level), and its tiers (lod0 high and mid, every other level
 * all three, unless given).
 */
export function lodChain({ bounds, coverage, levels, rig }: {
  bounds: { min: readonly number[]; max: readonly number[] }; coverage: LodCoverage;
  levels: { level: LodLevelName; variant: string; triangles: number; distance: number | null; tiers?: LodTier[] }[];
  rig?: LodChain["rig"];
}): LodChain {
  const radius = Math.hypot(...[0, 1, 2].map((axis) => bounds.max[axis]! - bounds.min[axis]!)) / 2;
  const lod0 = levels[0]?.triangles ?? 0;
  return {
    boundingSphere: { center: [0, 1, 2].map((axis) => (bounds.min[axis]! + bounds.max[axis]!) / 2), radius },
    coverage,
    levels: levels.map(({ level, variant, triangles, distance, tiers }) => ({
      level, variant, triangles, share: lod0 ? round4(triangles / lod0) : 0,
      minScreenSize: distance === null ? 0 : round4(radius / (distance * tan())),
      referenceMaxDistance: distance,
      tiers: tiers ?? (level === "lod0" ? ["high", "mid"] : [...LOD_TIER_NAMES]),
    })),
    ...(rig ? { rig } : {}),
  };
}

/**
 * The pixel size level `index`'s silhouette is measured at: the bounding sphere's diameter on screen where a tier
 * drawing both it and the level before switches to it, the largest over the tiers, and at least the policy's minimum.
 */
export function silhouettePixels(chain: Pick<LodChain, "levels">, index: number): number {
  const previous = chain.levels[index - 1], level = chain.levels[index];
  if (!previous || !level) throw new Error(`level ${index} has no level before it`);
  let pixels: number = LOD_SILHOUETTE.minPixels;
  for (const tier of LOD_TIER_NAMES) {
    if (!previous.tiers.includes(tier) || !level.tiers.includes(tier)) continue;
    const { minScreenSizeScale, resolution } = LOD_TIERS[tier];
    pixels = Math.max(pixels, Math.ceil(previous.minScreenSize * minScreenSizeScale * resolution[1]));
  }
  return pixels;
}

/** `chain` with each level after lod0 carrying its measured silhouette (`measured[i]` for level i + 1). */
export function withSilhouettes(chain: LodChain, measured: readonly { iou: number; pixels: number }[]): LodChain {
  if (measured.length !== chain.levels.length - 1) throw new Error(`${measured.length} silhouettes for ${chain.levels.length - 1} levels`);
  return { ...chain, levels: chain.levels.map((level, index) => index ? { ...level, silhouette: { iou: measured[index - 1]!.iou, pixels: measured[index - 1]!.pixels } } : level) };
}

const LEVEL_KEYS = new Set(["level", "variant", "triangles", "share", "minScreenSize", "referenceMaxDistance", "tiers", "silhouette"]);
const CHAIN_KEYS = new Set(["boundingSphere", "coverage", "levels", "rig"]);

/** Each far level's triangle allowance from the piece's visible surface. */
export type SkinnedProxyDensity = Readonly<Record<"lod4" | "impostor", number>>;

export function skinnedProxyTriangleLimit(previous: number, density: number): number {
  return Math.max(Math.floor(previous / 2), density);
}

/**
 * Whether `chain` meets the policy. Returns the problems, empty when it does. `impostor` says whether this piece must,
 * may or must not end in an impostor (vegetation and small far props may; skinned pieces never do, except as a
 * `skinned-proxy`: the humanoid pieces' last level, #1002, a mesh level over the piece's own rig of at most half the
 * level before, with no card's triangle cap). A skinned piece's `lod4` and impostor may be empty (0 triangles: a piece
 * a dressed figure no longer draws that far, docs/levels-of-detail.md#humanoid-pieces); every later level is then empty
 * too, and an empty level has no silhouette. `skinnedProxyDensity` replaces lod4's share band and lets the far
 * levels exceed half the previous count up to their surface quota. The full-detail triangle count remains the
 * upper limit.
 */
export function checkLodChain(chain: LodChain, { impostor = "allowed", skinnedProxyDensity }: {
  impostor?: "required" | "allowed" | "forbidden" | "skinned-proxy";
  skinnedProxyDensity?: SkinnedProxyDensity;
} = {}): string[] {
  const problems: string[] = [];
  const fail = (message: string) => problems.push(message);
  for (const key of Object.keys(chain)) if (!CHAIN_KEYS.has(key)) fail(`unknown field '${key}' (a level never carries its own collision or gameplay volumes)`);
  const { levels, boundingSphere } = chain;
  if (!(boundingSphere?.radius > 0) || boundingSphere.center?.length !== 3) fail("the bounding sphere needs a centre and a positive radius");
  if (!(chain.coverage in LOD_SILHOUETTE.minIoU)) fail(`coverage must be one of ${Object.keys(LOD_SILHOUETTE.minIoU).join(", ")}`);
  if (!Array.isArray(levels) || !levels.length) return [...problems, "the chain has no levels"];
  for (const level of levels) for (const key of Object.keys(level)) if (!LEVEL_KEYS.has(key)) fail(`${level.level}: unknown field '${key}'`);
  const proxy = impostor === "skinned-proxy";
  if (proxy && !chain.rig) fail("a skinned proxy needs the piece's rig");
  if (skinnedProxyDensity && !proxy) fail("far triangle density applies only to a skinned proxy chain");
  const forbidImpostor = impostor === "forbidden" || (chain.rig !== undefined && !proxy);
  // Empty levels: only a skinned piece's lod4 or impostor, and nothing after them comes back.
  const empty = (level: LodChainLevel) => level.triangles === 0 && level.level !== "lod0";
  levels.forEach((level, index) => {
    if (!empty(level)) return;
    if (!chain.rig || !(level.level === "lod4" || level.level === "impostor")) fail(`${level.level}: only a skinned piece's lod4 or impostor may be empty`);
    if (levels.slice(index + 1).some((later) => !empty(later))) fail(`${level.level}: a level after an empty one is empty too`);
  });

  // Order: lod0, the mesh levels in order (each needed until a level is irreducibly small), then at most one impostor.
  const names = levels.map((level) => level.level);
  const impostorAt = names.indexOf("impostor");
  if (names[0] !== "lod0") fail("the first level is lod0");
  if (impostorAt >= 0 && impostorAt !== names.length - 1) fail("the impostor is the last level");
  if (impostorAt >= 0 && forbidImpostor) fail(chain.rig ? "a skinned piece has no impostor" : "this piece has no impostor");
  if (impostorAt < 0 && (impostor === "required" || proxy)) fail(proxy ? "this piece ends in a skinned proxy" : "this piece ends in an impostor");
  const meshes = impostorAt >= 0 ? levels.slice(0, impostorAt) : levels;
  meshes.forEach((level, index) => { if (level.level !== (["lod0", ...LOD_MESH_LEVELS] as string[])[index]) fail(`level ${index} is ${(["lod0", ...LOD_MESH_LEVELS] as string[])[index] ?? "beyond lod4"}, not ${level.level}`); });
  const last = meshes[meshes.length - 1];
  if (last && last.level !== "lod3" && last.level !== "lod4" && last.triangles > LOD_IRREDUCIBLE_TRIANGLES) {
    fail(`${last.level} has ${last.triangles} triangles: the chain continues to lod3 unless a level is at most ${LOD_IRREDUCIBLE_TRIANGLES}`);
  }

  // Triangles: shares within the policy's bands, each mesh level at most half the one before, the impostor tiny.
  const lod0 = levels[0]!.triangles;
  if (!(Number.isInteger(lod0) && lod0 > 0)) fail("lod0 needs a positive whole triangle count");
  levels.forEach((level, index) => {
    const share = lod0 ? level.triangles / lod0 : 0;
    if (level.share !== round4(share) && Math.abs(level.share - share) > 5e-5) fail(`${level.level}: share ${level.share} is not triangles / lod0`);
    if (index === 0 || empty(level)) return;
    if (proxy && skinnedProxyDensity && (level.level === "lod4" || level.level === "impostor")) {
      const previous = levels[index - 1]!.triangles;
      const density = skinnedProxyDensity[level.level];
      if (!Number.isInteger(density) || density < 0) {
        fail(`${level.level}: expected a non-negative whole triangle count for the density allowance`);
      } else {
        const limit = Math.min(lod0, skinnedProxyTriangleLimit(previous, density));
        if (level.triangles > limit) fail(`${level.level}: ${level.triangles} triangles exceed the density-adjusted limit of ${limit}`);
      }
      return;
    }
    if (level.level === "impostor" && proxy) {
      if (level.triangles > levels[index - 1]!.triangles / 2) fail(`impostor: ${level.triangles} triangles, more than half of ${levels[index - 1]!.level}'s ${levels[index - 1]!.triangles}`);
      return;
    }
    if (level.level === "impostor") {
      if (level.triangles > IMPOSTOR_MAX_TRIANGLES) fail(`impostor: ${level.triangles} triangles, more than ${IMPOSTOR_MAX_TRIANGLES}`);
      return;
    }
    const band = LOD_LEVEL_SHARES[level.level as keyof typeof LOD_LEVEL_SHARES];
    if (band && (level.share < band.min || level.share > band.max)) {
      fail(`${level.level}: ${level.triangles} triangles are ${(level.share * 100).toFixed(1)} % of lod0, outside ${band.min * 100}–${band.max * 100} % (about ${band.target * 100} %)`);
    }
    if (level.triangles > levels[index - 1]!.triangles / 2) fail(`${level.level}: ${level.triangles} triangles, more than half of ${levels[index - 1]!.level}'s ${levels[index - 1]!.triangles}`);
  });

  // Switches: screen sizes fall to 0, distances rise to null, and agree with the bounding sphere.
  levels.forEach((level, index) => {
    const lastLevel = index === levels.length - 1;
    if (lastLevel ? level.minScreenSize !== 0 || level.referenceMaxDistance !== null : !(level.minScreenSize > 0) || !(Number(level.referenceMaxDistance) > 0)) {
      fail(`${level.level}: ${lastLevel ? "the last level has minScreenSize 0 and no referenceMaxDistance" : "needs a positive minScreenSize and referenceMaxDistance"}`);
    }
    if (index && !(level.minScreenSize < levels[index - 1]!.minScreenSize)) fail(`${level.level}: minScreenSize does not fall below ${levels[index - 1]!.level}'s`);
    if (!lastLevel && level.referenceMaxDistance && boundingSphere?.radius > 0) {
      const expected = boundingSphere.radius / (level.referenceMaxDistance * tan());
      if (Math.abs(level.minScreenSize - expected) > 1e-4) fail(`${level.level}: minScreenSize ${level.minScreenSize} does not match ${level.referenceMaxDistance} m (${expected.toFixed(4)})`);
    }
  });

  // Tiers: known names; a tier skips only the finest levels, and every tier draws the last one.
  for (const level of levels) for (const tier of level.tiers ?? []) if (!(tier in LOD_TIERS)) fail(`${level.level}: unknown tier '${tier}'`);
  for (const tier of LOD_TIER_NAMES) {
    const drawn = levels.map((level) => (level.tiers ?? []).includes(tier));
    const first = drawn.indexOf(true);
    if (first < 0 || drawn.slice(first).includes(false)) fail(`the ${tier} tier must draw every level from its first one to the last`);
  }

  // Silhouettes: measured against LOD0 at each switch, at least as large as any tier sees it, above the floor.
  const floor = LOD_SILHOUETTE.minIoU[chain.coverage] ?? 1;
  levels.forEach((level, index) => {
    if (!index) { if (level.silhouette) fail("lod0 carries no silhouette"); return; }
    if (empty(level)) { if (level.silhouette) fail(`${level.level}: an empty level carries no silhouette`); return; }
    if (!level.silhouette) { fail(`${level.level}: no measured silhouette`); return; }
    const needed = silhouettePixels(chain, index);
    if (level.silhouette.pixels < needed) fail(`${level.level}: silhouette measured at ${level.silhouette.pixels} px, smaller than its ${needed} px switch`);
    if (level.silhouette.iou < floor) fail(`${level.level}: silhouette IoU ${level.silhouette.iou} at its switch is below ${floor} (${chain.coverage})`);
  });
  return problems;
}

/** Triangles drawn by a document: every indexed or non-indexed triangle-list primitive. */
export function documentTriangles(document: Document): number {
  return document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())
    .reduce((sum, primitive) => sum + (primitive.getIndices() ?? primitive.getAttribute("POSITION")!).getCount() / 3, 0);
}

/**
 * Checks a chain against its levels' glTF documents (by variant): the declared triangle counts, COLOR_0 kept where
 * LOD0 has it (docs/kit-standard.md#known-traps), and for a skinned piece the same joints, sockets and clips on every
 * level as `rig` declares.
 */
export function checkLodChainDocuments(chain: LodChain, documents: Record<string, Document>): string[] {
  const problems: string[] = [];
  const lod0 = documents[chain.levels[0]?.variant ?? ""];
  const hasColour = (document: Document) => document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives()).every((primitive) => primitive.getAttribute("COLOR_0"));
  for (const level of chain.levels) {
    const document = documents[level.variant];
    if (!document) { problems.push(`${level.level}: no document for variant '${level.variant}'`); continue; }
    const triangles = documentTriangles(document);
    if (triangles !== level.triangles) problems.push(`${level.level}: declares ${level.triangles} triangles, the mesh has ${triangles}`);
    if (lod0 && hasColour(lod0) && !hasColour(document)) problems.push(`${level.level}: a primitive without COLOR_0, which lod0 has`);
    if (!chain.rig) continue;
    // A piece skinned per mesh (the generic body, one skin per region) shares the joints: count each once.
    const joints = [...new Set(document.getRoot().listSkins().flatMap((skin) => skin.listJoints().map((joint) => joint.getName())))];
    if (joints.length !== chain.rig.joints) problems.push(`${level.level}: ${joints.length} skin joints, not the rig's ${chain.rig.joints}`);
    const nodes = new Set(document.getRoot().listNodes().map((node) => node.getName()));
    for (const socket of chain.rig.sockets) if (!nodes.has(socket)) problems.push(`${level.level}: socket '${socket}' is missing`);
    const clips = new Set(document.getRoot().listAnimations().map((clip) => clip.getName()));
    for (const clip of chain.rig.clips) if (!clips.has(clip)) problems.push(`${level.level}: clip '${clip}' is missing`);
  }
  return problems;
}
