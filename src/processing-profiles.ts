// Composable asset processing profiles (#895, Production Studio moenarch-games/mmorpg#1431).
//
// A profile is not a class: an asset selects the capability facets it has (static scenery, a skinned living being,
// modular equipment, ...) and `composeProcessingProfile` merges their constraints into one validated, hashed profile.
// Each facet declares what it needs of levels of detail, materials, animation, origin/sockets, collision proxies and
// evidence. The merge takes the strictest requirement in every dimension and rejects combinations that contradict
// each other, so "skinned + modular-equipment" (worn clothing) and "static-scenery + vegetation" (a tree) are real
// profiles without a hierarchy. Algorithms stay with their owners (Blender recipes, 3d-lab); a profile only says
// which of them applies and what evidence a candidate must carry.
import { canonicalJson } from "./canonical.js";
import { sha256Text } from "./hash.js";
import { LOD_RATIOS } from "./lod-recipe.js";

export const PROCESSING_PROFILE_ID = "asset-tooling-processing-profile-v1";

export const PROCESSING_FACETS = Object.freeze([
  "static-scenery",
  "movable-rigid",
  "attached-rigid",
  "articulated",
  "skinned",
  "creature",
  "vegetation",
  "modular-equipment",
  "deformable",
] as const);
export type ProcessingFacet = (typeof PROCESSING_FACETS)[number];

/** Level-of-detail strategies from least to most restrictive; a composition takes the most restrictive one. */
export const LOD_STRATEGIES = Object.freeze(["edge-collapse", "card-thinning", "deformation-aware", "none"] as const);
export type LodStrategy = (typeof LOD_STRATEGIES)[number];

export const ANIMATION_KINDS = Object.freeze(["none", "node-transform", "skinned", "morph"] as const);
export type AnimationKind = (typeof ANIMATION_KINDS)[number];

/** Candidate collision shapes. They are review evidence only: each game owns its authoritative colliders. */
export const COLLISION_SHAPES = Object.freeze(["box", "sphere", "capsule", "convex-hull", "triangle-mesh"] as const);
export type CollisionShape = (typeof COLLISION_SHAPES)[number];
export const COLLISION_SPACES = Object.freeze(["asset-local", "part-local", "joint-local", "socket-local"] as const);
export type CollisionSpace = (typeof COLLISION_SPACES)[number];

/** `required`: proxies must be present; `declared`: proxies or an explicit "none" declaration; `none`: no opinion. */
const COLLISION_REQUIREMENTS = ["none", "declared", "required"] as const;
type CollisionRequirement = (typeof COLLISION_REQUIREMENTS)[number];
const SOCKET_REQUIREMENTS = ["none", "optional", "required"] as const;
type SocketRequirement = (typeof SOCKET_REQUIREMENTS)[number];

/** Checks `verifyProductionCandidate` measures from the candidate's own bytes. */
export const TECHNICAL_CHECKS = Object.freeze([
  "lod-order",
  "lod-reduction",
  "lod-unsupported",
  "material-names-stable",
  "material-limits",
  "no-animation",
  "skin-present",
  "sockets-present",
  "collision-declared",
  "collision-shapes",
  // #914: no clip of the shared humanoid rig turns a joint past assets/descriptors/humanoid.ranger.joint-limits.json.
  "joint-limits",
] as const);
export type TechnicalCheck = (typeof TECHNICAL_CHECKS)[number];

/** Evidence keys a processor or reviewer-facing capture must supply in the candidate's `evidence` map. */
export const EVIDENCE_KEYS = Object.freeze([
  "pose-deformation",
  "alpha-coverage",
  "pivot-frames",
  "socket-alignment",
  "deformation-range",
] as const);
export type EvidenceKey = (typeof EVIDENCE_KEYS)[number];

type Facet = {
  summary: string;
  excludes: readonly ProcessingFacet[];
  requiresOneOf: readonly ProcessingFacet[];
  lod: { strategy: LodStrategy | null; ratios: readonly number[] | null; unsupportedReason?: string };
  materials: { maxOpaque: number | null; maxCutout: number | null };
  animation: readonly AnimationKind[];
  origin: string;
  sockets: SocketRequirement;
  collision: { requirement: CollisionRequirement; shapes: readonly CollisionShape[]; space: CollisionSpace };
  checks: readonly TechnicalCheck[];
  evidence: readonly EvidenceKey[];
};

const STATIC_RATIOS = [LOD_RATIOS.static.lod1, LOD_RATIOS.static.lod2];
const BASE_CHECKS = ["lod-order", "material-names-stable"] as const;

// The constraints restate the existing contracts: docs/kit-standard.md (materials, collision, LOD reduction),
// docs/levels-of-detail.md (edge-collapse ratios, nature cards), docs/quadruped-rigid.md (pivots), docs/humanoid-sockets.md.
const FACETS: Record<ProcessingFacet, Facet> = {
  "static-scenery": {
    summary: "Placed, immovable scenery: buildings, rocks, modular pieces",
    excludes: ["movable-rigid", "articulated", "skinned", "creature", "deformable"],
    requiresOneOf: [],
    lod: { strategy: "edge-collapse", ratios: STATIC_RATIOS },
    materials: { maxOpaque: 1, maxCutout: 1 },
    animation: ["none"],
    origin: "ground-center",
    sockets: "none",
    collision: { requirement: "declared", shapes: ["box", "convex-hull", "triangle-mesh"], space: "asset-local" },
    checks: [...BASE_CHECKS, "lod-reduction", "material-limits", "no-animation", "collision-declared", "collision-shapes"],
    evidence: [],
  },
  "movable-rigid": {
    summary: "One rigid body that moves as a whole: crates, carts' loose parts, thrown props",
    excludes: ["static-scenery", "skinned", "creature", "deformable"],
    requiresOneOf: [],
    lod: { strategy: "edge-collapse", ratios: STATIC_RATIOS },
    materials: { maxOpaque: null, maxCutout: null },
    animation: ["none"],
    origin: "center-of-mass",
    sockets: "optional",
    collision: { requirement: "required", shapes: ["box", "sphere", "capsule", "convex-hull"], space: "asset-local" },
    checks: [...BASE_CHECKS, "lod-reduction", "collision-declared", "collision-shapes"],
    evidence: [],
  },
  // A kit declares `attached-rigid` instead of `movable-rigid` for rigid pieces that only ever move on a character's
  // socket (held weapons and tools, worn helmets): the wearer's body owns collision, so the piece declares none.
  "attached-rigid": {
    summary: "One rigid piece that moves only on a character socket: held weapons and tools, worn helmets; the wearer's body owns collision",
    excludes: ["static-scenery", "movable-rigid", "skinned", "creature", "deformable"],
    requiresOneOf: ["modular-equipment"],
    lod: { strategy: "edge-collapse", ratios: STATIC_RATIOS },
    materials: { maxOpaque: null, maxCutout: null },
    animation: ["none"],
    origin: "socket-grip",
    sockets: "required",
    collision: { requirement: "none", shapes: [...COLLISION_SHAPES], space: "socket-local" },
    checks: [...BASE_CHECKS, "lod-reduction"],
    evidence: [],
  },
  articulated: {
    summary: "Rigid parts on named pivot nodes animated by node transforms: doors, levers, quadruped-rigid animals",
    excludes: ["static-scenery"],
    requiresOneOf: [],
    lod: { strategy: "edge-collapse", ratios: STATIC_RATIOS },
    materials: { maxOpaque: null, maxCutout: null },
    animation: ["node-transform"],
    origin: "named-pivots",
    sockets: "optional",
    collision: { requirement: "declared", shapes: ["box", "sphere", "capsule", "convex-hull"], space: "part-local" },
    checks: [...BASE_CHECKS, "lod-reduction", "collision-declared", "collision-shapes"],
    evidence: ["pivot-frames"],
  },
  skinned: {
    summary: "Skinned living beings: humanoids and creatures deformed by a skeleton",
    excludes: ["static-scenery", "movable-rigid"],
    requiresOneOf: [],
    lod: { strategy: "deformation-aware", ratios: STATIC_RATIOS },
    materials: { maxOpaque: null, maxCutout: null },
    animation: ["skinned"],
    origin: "root-joint",
    sockets: "required",
    collision: { requirement: "declared", shapes: ["sphere", "capsule", "box"], space: "joint-local" },
    checks: [...BASE_CHECKS, "lod-reduction", "skin-present", "sockets-present", "collision-declared", "collision-shapes", "joint-limits"],
    evidence: ["pose-deformation"],
  },
  // A kit declares `creature` instead of `skinned` for skinned beings that carry no equipment (animals, monsters): the
  // same deformation-aware levels and pose evidence, but no figure sockets and no humanoid joint limits.
  creature: {
    summary: "Skinned creatures that carry no equipment: animals and monsters deformed by a skeleton, without figure sockets",
    excludes: ["static-scenery", "movable-rigid", "skinned", "modular-equipment"],
    requiresOneOf: [],
    lod: { strategy: "deformation-aware", ratios: STATIC_RATIOS },
    materials: { maxOpaque: null, maxCutout: null },
    animation: ["skinned"],
    origin: "root-joint",
    sockets: "none",
    collision: { requirement: "declared", shapes: ["sphere", "capsule", "box"], space: "joint-local" },
    checks: [...BASE_CHECKS, "lod-reduction", "skin-present", "collision-declared", "collision-shapes"],
    evidence: ["pose-deformation"],
  },
  vegetation: {
    summary: "Trees, bushes and ground cover built from leaf cards over an opaque core",
    excludes: [],
    requiresOneOf: [],
    lod: { strategy: "card-thinning", ratios: null },
    materials: { maxOpaque: 1, maxCutout: 1 },
    animation: ["none"],
    origin: "trunk-base",
    sockets: "none",
    collision: { requirement: "declared", shapes: ["capsule", "box", "convex-hull"], space: "asset-local" },
    checks: [...BASE_CHECKS, "lod-reduction", "material-limits", "collision-declared", "collision-shapes"],
    evidence: ["alpha-coverage"],
  },
  "modular-equipment": {
    summary: "Swappable equipment worn or held on a character socket: weapons, armour, clothing, hair",
    excludes: [],
    requiresOneOf: ["movable-rigid", "attached-rigid", "articulated", "skinned"],
    lod: { strategy: null, ratios: null },
    materials: { maxOpaque: null, maxCutout: null },
    animation: [],
    origin: "socket-grip",
    sockets: "required",
    collision: { requirement: "none", shapes: [...COLLISION_SHAPES], space: "socket-local" },
    checks: [...BASE_CHECKS, "sockets-present"],
    evidence: ["socket-alignment"],
  },
  deformable: {
    summary: "Objects whose shape changes at run time: cloth, ropes, banners, soft bodies",
    excludes: ["static-scenery", "movable-rigid"],
    requiresOneOf: [],
    lod: {
      strategy: "none",
      ratios: [],
      unsupportedReason: "shape changes at run time, so a rest-pose simplification error does not bound the deformed error",
    },
    materials: { maxOpaque: null, maxCutout: null },
    animation: ["morph"],
    origin: "rest-origin",
    sockets: "optional",
    collision: { requirement: "declared", shapes: ["sphere", "capsule", "box"], space: "asset-local" },
    checks: [...BASE_CHECKS, "lod-unsupported", "collision-declared", "collision-shapes"],
    evidence: ["deformation-range"],
  },
};

export type ProcessingProfile = {
  profile: typeof PROCESSING_PROFILE_ID;
  facets: ProcessingFacet[];
  lod: { strategy: LodStrategy; ratios: number[] | null; minReductionPerLevel: number; unsupported: { facet: ProcessingFacet; reason: string }[] };
  materials: { sameNameAcrossLevels: true; maxOpaque: number | null; maxCutout: number | null };
  animation: AnimationKind[];
  origins: string[];
  sockets: SocketRequirement;
  collision: { authority: "game"; requirement: CollisionRequirement; shapes: CollisionShape[]; spaces: CollisionSpace[] };
  checks: TechnicalCheck[];
  evidence: EvidenceKey[];
};

function strictest<T extends string>(order: readonly T[], values: readonly T[]): T {
  return values.reduce((best, value) => (order.indexOf(value) > order.indexOf(best) ? value : best), order[0]!);
}

const sortedUnique = <T extends string>(values: Iterable<T>) => [...new Set(values)].sort();

function minDefined(values: readonly (number | null)[]): number | null {
  const defined = values.filter((value): value is number => value !== null);
  return defined.length === 0 ? null : Math.min(...defined);
}

/** The facet's declared constraints, for documentation and review surfaces. */
export function processingFacet(id: ProcessingFacet) {
  if (!Object.hasOwn(FACETS, id)) throw new Error(`unknown processing facet '${id}'; expected one of ${PROCESSING_FACETS.join(", ")}`);
  return FACETS[id];
}

/**
 * Merge the selected facets into one profile. Throws on an unknown facet, an empty or duplicate selection, two facets
 * that exclude each other, a facet whose companion requirement is missing, or collision shapes with no common shape.
 */
export function composeProcessingProfile(selection: readonly string[]): ProcessingProfile {
  if (!Array.isArray(selection) || selection.length === 0) throw new Error("a processing profile needs at least one facet");
  if (new Set(selection).size !== selection.length) throw new Error("processing profile facets must not repeat");
  const facets = [...selection].sort() as ProcessingFacet[];
  const declared = facets.map((id) => [id, processingFacet(id)] as const);
  for (const [id, facet] of declared) {
    const conflict = facet.excludes.find((other) => facets.includes(other));
    if (conflict) throw new Error(`processing facets '${id}' and '${conflict}' cannot be combined`);
    if (facet.requiresOneOf.length > 0 && !facet.requiresOneOf.some((other) => facets.includes(other))) {
      throw new Error(`processing facet '${id}' needs one of ${facet.requiresOneOf.join(", ")}`);
    }
  }
  const strategies = declared.map(([, facet]) => facet.lod.strategy).filter((value): value is LodStrategy => value !== null);
  const strategy = strategies.length === 0 ? "edge-collapse" : strictest(LOD_STRATEGIES, strategies);
  const owner = declared.find(([, facet]) => facet.lod.strategy === strategy);
  const ratios = strategy === "none" ? [] : owner ? (owner[1].lod.ratios === null ? null : [...owner[1].lod.ratios]) : [...STATIC_RATIOS];
  const animated = sortedUnique(declared.flatMap(([, facet]) => facet.animation).filter((kind) => kind !== "none"));
  let shapes = [...COLLISION_SHAPES] as CollisionShape[];
  for (const [, facet] of declared) shapes = shapes.filter((shape) => facet.collision.shapes.includes(shape));
  if (shapes.length === 0) throw new Error(`processing facets ${facets.join(", ")} share no collision proxy shape`);
  return {
    profile: PROCESSING_PROFILE_ID,
    facets,
    lod: {
      strategy,
      ratios,
      minReductionPerLevel: 0.5,
      unsupported: declared
        .filter(([, facet]) => facet.lod.unsupportedReason !== undefined)
        .map(([facet, value]) => ({ facet, reason: value.lod.unsupportedReason! })),
    },
    materials: {
      sameNameAcrossLevels: true,
      maxOpaque: minDefined(declared.map(([, facet]) => facet.materials.maxOpaque)),
      maxCutout: minDefined(declared.map(([, facet]) => facet.materials.maxCutout)),
    },
    animation: animated.length === 0 ? ["none"] : animated,
    origins: sortedUnique(declared.map(([, facet]) => facet.origin)),
    sockets: strictest(SOCKET_REQUIREMENTS, declared.map(([, facet]) => facet.sockets)),
    collision: {
      authority: "game",
      requirement: strictest(COLLISION_REQUIREMENTS, declared.map(([, facet]) => facet.collision.requirement)),
      shapes: shapes.sort(),
      spaces: sortedUnique(declared.map(([, facet]) => facet.collision.space)),
    },
    checks: sortedUnique(declared.flatMap(([, facet]) => facet.checks)),
    evidence: sortedUnique(declared.flatMap(([, facet]) => facet.evidence)),
  };
}

/** The SHA-256 of a composed profile's canonical JSON: the identity a candidate manifest records. */
export function processingProfileSha256(profile: ProcessingProfile): string {
  return sha256Text(canonicalJson(profile));
}
