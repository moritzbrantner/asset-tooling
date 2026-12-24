// The limestone kit's sculpted pieces as the steps of a Studio graph (asset-tooling#1239, docs/limestone-rocks.md), run by
// src/rock-steps.ts. The kit build takes its outcrops and ledge from here, so a graph with these settings gives the same
// files.
import { rockSteps, runRockSteps, type RockSettings, type RockSteps } from "./rock-steps.js";

export const LIMESTONE_OUTCROPS = ["outcrop-1", "outcrop-2", "ledge"] as const;
export type LimestoneOutcrop = (typeof LIMESTONE_OUTCROPS)[number];

/** Per piece: its shape, its triangles, its baked edge in pixels, and the grid it is sculpted on. A long low rock takes a
 * coarser one: on the fine grid the cut to its budget collapses the body. */
const PIECES: Record<LimestoneOutcrop, { rock: RockSettings; triangles: number; edge: number; detail: number }> = {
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
export function limestoneOutcropSteps(part: LimestoneOutcrop, levels: readonly [number, number, number], distances: readonly [number, number, number]): RockSteps {
  const { rock, triangles, edge, detail } = PIECES[part];
  return rockSteps({ rock: { ...rock, Bury: OUTCROP_BURY, Detail: detail }, triangles, bake: { "Texture Size": edge, Margin: MARGIN, Border: BORDER }, levels, distances });
}

/** Runs a piece's steps; each step's files land in `<directory>/<step>`. */
export function runLimestoneOutcrop(part: LimestoneOutcrop, options: {
  directory: string; cacheDirectory: string; levels: readonly [number, number, number]; distances: readonly [number, number, number]; log?: (line: string) => void;
}) {
  return runRockSteps(part, limestoneOutcropSteps(part, options.levels, options.distances), options);
}
