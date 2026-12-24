// The greyhaven-nature kit's levels of detail (docs/greyhaven-nature-bundle.md#levels-of-detail). The tree, pine and
// bush kits share these numbers, so they stand apart from the kit's build, which reads the Geometry Nodes library.

/**
 * Levels of detail (#449). LOD0 is the member itself (variant `default`); `lod1` and `lod2` keep its frame, so a
 * consumer swaps them in place. adapters/blender/nature_lod.py builds the trees' and bushes' from the placed LOD0, the
 * rocks' are the Levels of Detail step's.
 */
export const NATURE_LOD_VARIANTS = ["lod1", "lod2"] as const;
/**
 * Where LOD0 and lod1 end per family, in metres at the reference FOV (#534). Each level's minScreenSize follows from the
 * member's own bounding sphere: fixed ratios would turn small members into hulls right by the camera.
 */
export const NATURE_LOD_DISTANCES = { tree: [90, 300], rock: [60, 180], bush: [60, 180] } as const;
/** Each descriptor entry carries its level-of-detail chain under this field. */
export const NATURE_LODS = "lods";
/** ... and its kit-lod-chain-v1 chain, every level with its tiers and silhouette, under this one (#960). */
export const NATURE_LOD_CHAIN = "lodChain";
export const NATURE_LOD_METRIC = "projected-bounding-sphere-height-fraction";
/** The vertical field of view (degrees) the descriptor's convenience switch distances are computed for. */
export const NATURE_LOD_REFERENCE_FOV_Y = 60;
const TREE_LOD1 = { method: "thin", seed: 449, keep: 0.32 } as const;
const TREE_LOD2 = { neighbours: 8, coreShare: 0.4 } as const;
/** The shares of LOD0's triangles a rock's lod1, lod2 and lod3 keep. */
export const NATURE_ROCK_LEVELS = [0.35, 0.1, 0.04] as const;
/** nature_lod.py arguments for lod1 and lod2, by tree shape, and for the bushes. */
export const NATURE_LOD_RECIPES = {
  broadleaf: [{ ...TREE_LOD1, grow: 0.9, barkRatio: 0.3 },
    { ...TREE_LOD2, method: "hull", inflate: 1, fit: 0.9, hullTriangles: 800, gain: 0.85, underside: 0.6, barkRatio: 0.08 }],
  conifer: [{ ...TREE_LOD1, grow: 0.85, barkRatio: 0.4 },
    { ...TREE_LOD2, method: "envelope", bands: 28, sectors: 12, fit: 0.5, gain: 0.62, underside: 0.5, barkRatio: 0.15 }],
  // Bushes have no bark, so no barkRatio.
  bush: [{ method: "thin", seed: 449, keep: 0.3, grow: 0.7 },
    { method: "hull", inflate: 2.2, fit: 0.95, hullTriangles: 120, neighbours: 8, coreShare: 0.3, gain: 1.1, underside: 0.75 }],
} as const;
/**
 * The kit-lod-chain-v1 chain (#960, src/kit-lod-policy.ts): the descriptor's `lods` keep LOD0, lod1 and lod2 for
 * existing consumers; each entry's `lodChain` adds `lod3` for every member and an `impostor` for the trees and bushes.
 */
export const NATURE_CHAIN_VARIANTS = ["lod3", "impostor"] as const;
/** nature_lod.py arguments for lod3: coarser versions of the trees' and bushes' lod2. */
export const NATURE_LOD3_RECIPES = {
  broadleaf: { ...NATURE_LOD_RECIPES.broadleaf[1], hullTriangles: 260, barkRatio: 0.04 },
  conifer: { ...NATURE_LOD_RECIPES.conifer[1], bands: 16, sectors: 8, barkRatio: 0.06 },
  bush: { ...NATURE_LOD_RECIPES.bush[1], hullTriangles: 48 },
} as const;
/**
 * The trees' leaf-card level between lod1 and the far shells (#999): nature_lod.py's `cards`, about 1,000 triangles of
 * fewer, larger cards (a subset of lod1's, by the same seed) over a reduced core. It is the chain's `lod2` for the
 * trees; the card-free shell stays variant `lod2` in the descriptor's `lods` for consumers that read those.
 */
export const NATURE_TREE_CARDS_VARIANT = "cards";
export const NATURE_TREE_CARDS_RECIPES = {
  broadleaf: { ...TREE_LOD1, method: "cards", keep: 0.25, grow: 0.9, coreTriangles: 200, barkRatio: 0.08 },
  conifer: { ...TREE_LOD1, method: "cards", keep: 0.11, grow: 0.8, coreTriangles: 250, barkRatio: 0.15 },
} as const;
/** adapters/blender/lod_impostor.py arguments: four crossed planes, a 2 x 2 atlas of `cell` px views. */
export const NATURE_IMPOSTORS = {
  tree: { planes: 4, cell: 256, samples: 16, dilate: 8, crown: 0.6, material: "Impostor" },
  bush: { planes: 4, cell: 128, samples: 16, dilate: 8, crown: 0.4, material: "Impostor" },
} as const;
/** Where each chain level ends, in metres at the reference FOV on the high tier; the last level has none. */
export const NATURE_CHAIN_DISTANCES = { tree: [90, 300, 450, 650], rock: [60, 180, 360], bush: [60, 180, 240, 320] } as const;
