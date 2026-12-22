// The limestone kit's sculpted pieces as the steps of a Studio graph (asset-tooling#1239, docs/limestone-rocks.md):
// Bedded Rock -> Simplify Mesh -> Bake Rock Surface -> Levels of Detail -> Check Levels, and Collision Mesh from the
// sculpt. The kit build takes its outcrops and ledge from here, so a graph with these settings gives the same files.
import path from "node:path";
import { runGeometryNodeGroup, type GeometryInput, type GeometryNodeValue, type GeometryNodesRunResult } from "./geometry-nodes.js";

export const LIMESTONE_OUTCROPS = ["outcrop-1", "outcrop-2", "ledge"] as const;
export type LimestoneOutcrop = (typeof LIMESTONE_OUTCROPS)[number];
export type OutcropStep = "sculpt" | "simplify" | "bake" | "levels" | "check" | "collision";
type Settings = Record<string, GeometryNodeValue>;

/** Per piece: its shape, its triangles, its baked edge in pixels, and the grid it is sculpted on. A long low rock takes a
 * coarser one: on the fine grid the cut to its budget collapses the body. */
const PIECES: Record<LimestoneOutcrop, { rock: Settings; triangles: number; edge: number; detail: number }> = {
  "outcrop-1": { rock: { Seed: 5401, Width: 12.06, Depth: 7.792, Height: 4.462, "Lean X": 0.3, "Lean Y": -0.1, Taper: 0.2 }, triangles: 2000, edge: 1024, detail: 0.03 },
  "outcrop-2": { rock: { Seed: 5402, Width: 8.551, Depth: 5.91, Height: 3.214, "Lean X": -0.2, "Lean Y": 0.15, Taper: 0.24 }, triangles: 1800, edge: 1024, detail: 0.03 },
  ledge: { rock: { Seed: 5403, Width: 11.973, Depth: 5.758, Height: 1.836, "Lean X": 0, "Lean Y": 0.1, Taper: 0.16 }, triangles: 1800, edge: 512, detail: 0.06 },
};
export const OUTCROP_BURY = 0.4;
/** Texels between the islands of a piece's maps. The operation's default of 4 costs the ledge a third of its sharpness. */
const MARGIN = 2;
/** The share of a piece's maps kept empty along the edges: its gutter in the kit's atlas. */
const BORDER = 0.02;

/** Every step's group and settings for a piece. What is not named is the group's default. */
export function limestoneOutcropSteps(part: LimestoneOutcrop, levels: readonly [number, number, number], distances: readonly [number, number, number]): Record<OutcropStep, { group: string; values: Settings }> {
  const { rock, triangles, edge, detail } = PIECES[part];
  return {
    sculpt: { group: "Bedded Rock", values: { ...rock, Bury: OUTCROP_BURY, Detail: detail } },
    simplify: { group: "Simplify Mesh", values: { Triangles: triangles, "Part Triangles": 16 } },
    bake: { group: "Bake Rock Surface", values: { "Texture Size": edge, Margin: MARGIN, Border: BORDER, "Tangent Space": true } },
    levels: { group: "Levels of Detail", values: { "Level 1": levels[0], "Level 2": levels[1], "Level 3": levels[2] } },
    check: { group: "Check Levels", values: { Triangles: triangles, "Mesh Ends": distances[0], "Level 1 Ends": distances[1], "Level 2 Ends": distances[2] } },
    collision: { group: "Collision Mesh", values: { "Lean X": rock["Lean X"]!, "Lean Y": rock["Lean Y"]!, Bury: OUTCROP_BURY } },
  };
}

/** Runs a piece's steps; each step's files land in `<directory>/<step>`. */
export async function runLimestoneOutcrop(part: LimestoneOutcrop, options: {
  directory: string; cacheDirectory: string; levels: readonly [number, number, number]; distances: readonly [number, number, number]; log?: (line: string) => void;
}) {
  const steps = limestoneOutcropSteps(part, options.levels, options.distances);
  const run = (step: OutcropStep, geometry: Record<string, GeometryInput>) => {
    options.log?.(`${part}: ${steps[step].group}`);
    return runGeometryNodeGroup({ schemaVersion: 1, ...steps[step], geometry }, {
      outputDirectory: path.join(options.directory, step), baseDirectory: options.directory, cacheDirectory: options.cacheDirectory,
    });
  };
  const from = (result: GeometryNodesRunResult, socket = "Mesh"): GeometryInput => ({ glb: result.outputs[socket]!.glb.path, sidecar: result.outputs[socket]!.sidecar.path });
  const sculpt = await run("sculpt", {}), rock = from(sculpt);
  const simplify = await run("simplify", { Mesh: rock });
  const [bake, collision] = await Promise.all([run("bake", { Detailed: rock, Mesh: from(simplify) }), run("collision", { Mesh: rock })]);
  const levels = await run("levels", { Mesh: from(bake) });
  const check = await run("check", { Mesh: from(bake), "Level 1": from(levels, "Level 1"), "Level 2": from(levels, "Level 2"), "Level 3": from(levels, "Level 3") });
  return { sculpt, simplify, bake, levels, check, collision } satisfies Record<OutcropStep, GeometryNodesRunResult>;
}
