// The limestone kit's sculpted pieces, run from the kit's saved Studio graph (#1308, docs/limestone-rocks.md#edit). The
// graph holds each piece's settings; the levels, their check and the hull are the kit's own steps after it.
import { readFile } from "node:fs/promises";
import { geometryGraphSteps, parseGeometryGraph, runGeometryGraph, type GeometryGraph } from "./geometry-graph.js";
import { rockKitSteps, runRockKitSteps } from "./rock-steps.js";

export const LIMESTONE_OUTCROPS = ["outcrop-1", "outcrop-2", "ledge"] as const;
export type LimestoneOutcrop = (typeof LIMESTONE_OUTCROPS)[number];

/** The kit's graph as it is saved in this repository. */
export const limestoneGraph = async () => parseGeometryGraph(await readFile(new URL("../adapters/blender/limestone-rocks.workflow.json", import.meta.url), "utf8"));

/** The graph's node for each step of a piece. The build runs the baked node with everything before it. */
const nodes = (part: LimestoneOutcrop) => ({ sculpt: part, simplify: `${part}-simplified`, bake: `${part}-baked` });

/** The graph's steps for a piece. Its atlas and grade are Studio's preview: the kit packs all its pieces on one atlas itself. */
export const limestoneOutcropSteps = (graph: GeometryGraph, part: LimestoneOutcrop) => geometryGraphSteps(graph, [nodes(part).bake]);

/** Runs a piece; each step's files land in `<directory>/<step>`. `rock` are the sculpt's settings. */
export async function runLimestoneOutcrop(part: LimestoneOutcrop, options: {
  graph: GeometryGraph; directory: string; cacheDirectory: string; levels: readonly [number, number, number]; distances: readonly [number, number, number]; log?: (line: string) => void;
}) {
  const steps = limestoneOutcropSteps(options.graph, part), ids = nodes(part);
  const setting = (id: string, name: string) => {
    const value = steps.find((step) => step.id === id)?.values[name];
    if (typeof value !== "number") throw new Error(`the limestone graph gives ${id} no ${name}, which the kit reads`);
    return value;
  };
  const rock = { "Lean X": setting(ids.sculpt, "Lean X"), "Lean Y": setting(ids.sculpt, "Lean Y"), Bury: setting(ids.sculpt, "Bury") };
  const after = rockKitSteps({ rock, triangles: setting(ids.simplify, "Triangles"), levels: options.levels, distances: options.distances });
  const folders = new Map(Object.entries(ids).map(([step, id]) => [id, step]));
  const made = await runGeometryGraph(steps, { ...options, folder: (id) => folders.get(id) ?? id });
  const [sculpt, simplify, bake] = [made[ids.sculpt]!, made[ids.simplify]!, made[ids.bake]!];
  return { rock, runs: { sculpt, simplify, bake, ...await runRockKitSteps(part, after, { sculpt, bake }, options) } };
}
