// Build the limestone rock kit for mmorpg's Greyhaven (docs/limestone-rocks.md, #536):
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-limestone-rocks.ts [--textures full|half] [--surface baked|layered] --out <directory>
// <directory> becomes the object-store root; the bundle is exported to <directory>/bundle and packed to
// <directory>/limestone-rocks.kit.tar. `--surface layered` is the #567 trial and packs limestone-rocks-layered.kit.tar
// instead. The steps are in scripts/baked-rock-kit.ts; the outcrops and the ledge come from the kit's saved
// Studio graph, adapters/blender/limestone-rocks.workflow.json (#1308), run by src/limestone-outcrops.ts.
import { readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import type { GeometryNodesRunResult } from "../src/geometry-nodes.ts";
import { LIMESTONE_OUTCROPS, limestoneGraph, runLimestoneOutcrop, type LimestoneOutcrop } from "../src/limestone-outcrops.ts";
import { GREYHAVEN_MOSS } from "../src/surface-detail.ts";
import { GENERATION_CACHE_DIRECTORY_ENV } from "./generation-cache.ts";
import { bakedRockKey, buildBakedRockKit, createBakedRockSpec, ROCK_MOSS_MASK, ROCK_SCAN_RECIPE, runBakedRockKitCli, scanSources, type BakedRockKit, type RockSurface } from "./baked-rock-kit.ts";

/**
 * The CC0 Poly Haven scans the blocks and the scree are built from (#1139, docs/rock-scans.md), as limestone_rocks.py's
 * `SCANS`: the two moss sets' angular stones and slabs (a plain roughness map) and a square-edged block. The outcrops and
 * the ledge are sculpted by the graph steps (`steps` below).
 */
export const LIMESTONE_SCANS = { rock_moss_set_01: "rough", rock_moss_set_02: "rough", namaqualand_boulder_03: "arm" } as const;

/** In the order of the recipe's tables, which the atlas's numbered inputs follow. */
export const LIMESTONE_PARTS = ["outcrop-1", "outcrop-2", "ledge", "block-1", "block-2", "block-3", "scree-1", "scree-2"] as const;
export type LimestonePart = (typeof LIMESTONE_PARTS)[number];
/** Where LOD0 and lod1 end, in metres at the reference FOV, for every piece. */
export const LIMESTONE_LOD_DISTANCES = [60, 180] as const;
/**
 * The kit LOD policy's chain (#960, #1000) on the outcrops and the ledge, which LOD0 brings within the rock budget: lod1
 * to lod3 at 48, 23.5 and 11.5 % of LOD0, ending at 60, 180 and 300 m, where lod3 still keeps 0.9 of the silhouette with
 * the rubble round the foot thinned out. The blocks and scree keep their two levels: their small stones lose too much
 * silhouette below lod2.
 */
export const LIMESTONE_LOD_CHAIN = { ratios: [0.48, 0.235, 0.115], distances: [60, 180, 300], parts: ["outcrop-1", "outcrop-2", "ledge"] } as const satisfies BakedRockKit<LimestonePart>["lodChain"];
/** The rock each sculpted piece was fitted to, which its descriptor has always given: half extents without the foot and the stones, and height. The graph gives the lean. */
const OUTCROP_FITS: Record<LimestoneOutcrop, { radii: number[]; height: number }> = {
  "outcrop-1": { radii: [4.6, 2.9], height: 4.4 }, "outcrop-2": { radii: [3.6, 2.3], height: 3.2 }, ledge: { radii: [4.4, 2], height: 1.8 },
};
/** A hull's GLB as the descriptor's `collisionMesh`: shared vertices to the millimetre. */
async function triangleMesh(glb: Uint8Array) {
  const primitive = (await new NodeIO().readBinary(glb)).getRoot().listMeshes()[0]!.listPrimitives()[0]!, position = primitive.getAttribute("POSITION")!;
  const vertices: number[][] = [], ids = new Map<string, number>();
  const corners = Array.from(primitive.getIndices()!.getArray()!, (index) => {
    const point = (position.getElement(index, []) as number[]).map((value) => Number(value.toFixed(3)) + 0), key = point.join();
    if (!ids.has(key)) ids.set(key, vertices.push(point) - 1);
    return ids.get(key)!;
  });
  return { shape: "triangle-mesh", vertices, triangles: Array.from({ length: corners.length / 3 }, (_, i) => corners.slice(i * 3, i * 3 + 3)) };
}
export const LIMESTONE_KIT: BakedRockKit<LimestonePart> = {
  release: "limestone-rocks", tarName: "limestone-rocks.kit.tar", keyPrefix: "limestone-rocks.kit", material: "limestone-rock",
  descriptorSchema: "limestone-rocks-descriptor-v1", descriptorAttachment: "limestone-rocks-descriptor", parts: LIMESTONE_PARTS,
  recipe: "adapters/blender/limestone_rocks.py", recipeInputs: { outcrop: "adapters/blender/cliff_outcrop.py", grade: "adapters/blender/stone_grade.py", scan: ROCK_SCAN_RECIPE },
  // The rock scans, and the terrain's own scans, so the rock's foot matches the ground around it.
  sources: {
    rockColour: "poly-haven.rock-face-03-diff-2k-jpg",
    rockHeight: "poly-haven.rock-face-03-disp-2k-jpg",
    grassColour: "poly-haven.forrest-ground-01-diff-2k-jpg",
    gravelColour: "poly-haven.rocks-ground-02-diff-2k-jpg",
    mossColour: "poly-haven.mossy-rock-diff-2k-jpg",
    ...scanSources(LIMESTONE_SCANS),
  },
  lodDistances: LIMESTONE_LOD_DISTANCES, lodChain: LIMESTONE_LOD_CHAIN,
  convexPieces: { cuts: {
    "outcrop-1": { threshold: 0.2 }, "outcrop-2": { threshold: 0.2 }, ledge: { threshold: 0.2 },
    "block-1": { threshold: 0.15 }, "block-2": { threshold: 0.15 }, "block-3": { threshold: 0.15 },
  } },
  // render-engine's material moss (worldgen#212), by the mask in COLOR_0's alpha, and the stone detail normal up close. The
  // scanned pieces bake no moss; the sculpted ones still carry their baked moss.
  surfaceDetail: { seed: "limestone-rocks", materials: { "limestone-rock": { map: "stone-rough", moss: { fields: GREYHAVEN_MOSS, mask: ROCK_MOSS_MASK } } } },
  surface: { recipe: "adapters/blender/limestone_rock_surface.py", release: "limestone-rocks-layered", tarName: "limestone-rocks-layered.kit.tar", material: "limestone-rock-layered" },
  steps: {
    parts: LIMESTONE_OUTCROPS,
    build: async (part, { directory, cacheDirectory: own, log }) => {
      // GitHub keeps only the shared cache between builds, not the build folder (#1261).
      const cacheDirectory = process.env[GENERATION_CACHE_DIRECTORY_ENV] || own;
      const { rock, runs: made } = await runLimestoneOutcrop(part as LimestoneOutcrop, { graph: await limestoneGraph(), directory, cacheDirectory, log, levels: LIMESTONE_LOD_CHAIN.ratios, distances: LIMESTONE_LOD_CHAIN.distances });
      const read = async (run: GeometryNodesRunResult, socket = "Mesh") => new Uint8Array(await readFile(run.outputs[socket]!.glb.path));
      return {
        levels: [{ variant: "default", glb: await read(made.bake) }, ...await Promise.all((["lod1", "lod2", "lod3"] as const).map(async (variant, index) => ({ variant, glb: await read(made.levels, `Level ${index + 1}`) })))],
        // Blender's Y points away from glTF's Z.
        observations: { fit: { ...OUTCROP_FITS[part as LimestoneOutcrop], lean: [rock["Lean X"], 0 - rock["Lean Y"]] }, bury: rock.Bury, collisionMesh: await triangleMesh(await read(made.collision)), scans: [] },
        masks: await read(made.simplify),
        lineage: Object.fromEntries(Object.entries(made).map(([step, run]) => [step, { group: run.group, cacheKey: run.cacheKey }])),
      };
    },
  },
  placement: "Each rock's foot runs `bury` metres below y = 0 so it meets uneven ground. Scree lies loose on any terrain and declares `collision: \"none\"`; every other piece carries `collisionMesh`, a closed outward-wound triangle mesh that leaves the soft apron out, and `collisionPieces`, convex solids that follow the rock and its loose stones as they are drawn.",
};
export const LIMESTONE_RELEASE = LIMESTONE_KIT.release;
export const LIMESTONE_MATERIAL = LIMESTONE_KIT.material;
export const LIMESTONE_DESCRIPTOR_ATTACHMENT = LIMESTONE_KIT.descriptorAttachment;
export const limestoneKey = (part: LimestonePart) => bakedRockKey(LIMESTONE_KIT, part);

export function createLimestoneSpec({ part, scriptSha256, outcropSha256, gradeSha256, scanSha256, inputSha256, blenderVersion }: {
  part: LimestonePart; scriptSha256: string; outcropSha256: string; gradeSha256: string; scanSha256: string; inputSha256: Record<string, string>; blenderVersion: string;
}) {
  return createBakedRockSpec(LIMESTONE_KIT, { part, recipeSha256: { script: scriptSha256, outcrop: outcropSha256, grade: gradeSha256, scan: scanSha256 }, inputSha256, blenderVersion });
}

export const buildLimestoneRocks = (options: { outDir: string; surface?: RockSurface; log?: (line: string) => void }) => buildBakedRockKit(LIMESTONE_KIT, options);

if (import.meta.main) await runBakedRockKitCli("scripts/build-limestone-rocks.ts", LIMESTONE_KIT);
