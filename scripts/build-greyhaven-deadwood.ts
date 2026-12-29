// Build the Greyhaven deadwood kit (docs/greyhaven-deadwood.md, #573, #1495):
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-greyhaven-deadwood.ts [--textures full|half] --out <directory>
// <directory> becomes the object-store root; the bundle is exported to <directory>/bundle and packed to
// <directory>/greyhaven-deadwood.kit.tar. The steps are in scripts/baked-rock-kit.ts: the fallen wood is built from CC0
// scans and dense sculpts baked onto game meshes, as the scanned rocks are.
import { bakedRockKey, buildBakedRockKit, createBakedRockSpec, ROCK_SCAN_RECIPE, runBakedRockKitCli, scanSources, type BakedRockKit } from "./baked-rock-kit.ts";

/** In the order of the recipe's `CELLS`; the branches, which keep their scan's own maps, come last. */
export const DEADWOOD_PIECES = ["log-oak", "log-pine", "log-hollow", "stump-oak", "stump-pine", "root-plate", "branch-pile", "branches-scatter"] as const;
export type DeadwoodPiece = (typeof DEADWOOD_PIECES)[number];
/** Walk-through pieces; every other piece is solid and carries `collisionMesh`. */
export const DEADWOOD_WALK_THROUGH: readonly DeadwoodPiece[] = ["branch-pile", "branches-scatter"];
/** The CC0 Poly Haven scans (`SCANS` in the recipe): two fallen trunks and three dry branches. */
export const DEADWOOD_SCANS = { dead_tree_trunk_02: "arm", dead_tree_trunk: "arm", dry_branches_medium_01: "arm" } as const;
export const DEADWOOD_BRANCH_MATERIAL = "Greyhaven_Deadwood_Branches";
/** No piece may exceed this many triangles at full detail. */
export const DEADWOOD_TRIANGLES = 2600;
/** Where LOD0 and lod1 end for a piece up to 1 m across, in metres at the reference FOV; scaledLodDistances grows them for larger pieces. */
export const DEADWOOD_LOD_DISTANCES = [60, 180] as const;

export const DEADWOOD_KIT: BakedRockKit<DeadwoodPiece> = {
  release: "greyhaven-deadwood", tarName: "greyhaven-deadwood.kit.tar", keyPrefix: "greyhaven-deadwood.kit", material: "Greyhaven_Deadwood",
  descriptorSchema: "greyhaven-deadwood-descriptor-v1", descriptorAttachment: "greyhaven-deadwood-descriptor", parts: DEADWOOD_PIECES,
  recipe: "adapters/blender/greyhaven_deadwood.py",
  recipeInputs: {
    outcrop: "adapters/blender/cliff_outcrop.py", scan: ROCK_SCAN_RECIPE, relief: "adapters/blender/high_to_low.py", bake: "adapters/blender/lod_bake.py",
    limestone: "adapters/blender/limestone_rocks.py", trees: "adapters/blender/greyhaven_trees.py",
  },
  sources: {
    mossColour: "poly-haven.mossy-rock-diff-2k-jpg", soilColour: "poly-haven.forrest-ground-01-diff-2k-jpg",
    oakColour: "poly-haven.bark-brown-02-diff-2k-jpg", oakHeight: "poly-haven.bark-brown-02-disp-2k-jpg",
    oakNormal: "poly-haven.bark-brown-02-nor-gl-2k-jpg", oakRough: "poly-haven.bark-brown-02-rough-2k-jpg",
    pineColour: "poly-haven.pine-bark-diff-2k-jpg", pineHeight: "poly-haven.pine-bark-disp-2k-jpg",
    pineNormal: "poly-haven.pine-bark-nor-gl-2k-jpg", pineRough: "poly-haven.pine-bark-arm-2k-jpg",
    ...scanSources(DEADWOOD_SCANS, "2k"),
  },
  lodDistances: DEADWOOD_LOD_DISTANCES, scaleLodDistances: true,
  normalMapSpace: "object",
  ownMaps: { parts: DEADWOOD_WALK_THROUGH, material: DEADWOOD_BRANCH_MATERIAL },
  // Twigs and roots thinner than 10 cm stay walk-through, as on the trees. The root plate's ragged soil takes a coarser cut.
  convexPieces: {
    cuts: {
      "log-oak": { threshold: 0.1, thin: 0.1 }, "log-pine": { threshold: 0.1, thin: 0.1 }, "log-hollow": { threshold: 0.1, thin: 0.1 },
      "stump-oak": { threshold: 0.1, thin: 0.1 }, "stump-pine": { threshold: 0.1, thin: 0.1 }, "root-plate": { threshold: 0.14, thin: 0.1 },
    },
    hollow: ["log-hollow"],
  },
  placement: "Logs lie along X with the origin at the centre of their footprint on the ground; each sinks a few centimetres into it. "
    + "Stumps stand on the origin with their root flare 0.25 m below the ground. The root plate stands across X with its foot on the origin, 0.25 m buried, "
    + "and the torn stub of its trunk leaving towards +X: place a log beyond it to finish the fallen tree, and dig a hollow on the -X side if the terrain allows. "
    + "Branch piles and scatters centre on the origin on the ground. Turn every piece about +Y and scale it about 0.85 to 1.2; the game owns where deadwood lies. "
    + "Logs, stumps and the root plate carry `collisionMesh`, a closed, outward-wound mesh a character can step or climb onto, and the same wood as convex solids in `collisionPieces`; the branch pile and scatter are "
    + "walk-through and declare `collision: \"none\"`.",
};
export const DEADWOOD_RELEASE = DEADWOOD_KIT.release;
export const DEADWOOD_MATERIAL = DEADWOOD_KIT.material;
export const DEADWOOD_DESCRIPTOR_ATTACHMENT = DEADWOOD_KIT.descriptorAttachment;
export const deadwoodKey = (piece: DeadwoodPiece) => bakedRockKey(DEADWOOD_KIT, piece);

export const createDeadwoodSpec = (options: Parameters<typeof createBakedRockSpec<DeadwoodPiece>>[1]) => createBakedRockSpec(DEADWOOD_KIT, options);
export const buildGreyhavenDeadwood = (options: { outDir: string; log?: (line: string) => void }) => buildBakedRockKit(DEADWOOD_KIT, options);

if (import.meta.main) await runBakedRockKitCli("scripts/build-greyhaven-deadwood.ts", DEADWOOD_KIT);
