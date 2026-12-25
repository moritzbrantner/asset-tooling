// A rock as the steps of a Studio graph (docs/geometry-nodes.md#mesh-operations): Bedded Rock -> Simplify Mesh -> Bake
// Rock Surface -> Levels of Detail -> Check Levels, and Collision Mesh from the sculpt. src/nature-rocks.ts (#1305) gives
// the settings of all of them. The limestone kit's first three are its saved graph (src/limestone-outcrops.ts, #1308),
// and only the kit's own steps, from the levels on, come from here.
import path from "node:path";
import { geometryFrom } from "./geometry-graph.js";
import { runGeometryNodeGroup, type GeometryInput, type GeometryNodeValue, type GeometryNodesRunResult } from "./geometry-nodes.js";

export type RockSettings = Record<string, GeometryNodeValue>;
type Step = { group: string; values: RockSettings };
type Steps<Name extends string> = Record<Name, Step>;
export type RockKitSteps = Steps<"levels" | "check" | "collision">;
export type RockSteps = Steps<"sculpt" | "simplify" | "bake"> & RockKitSteps;
type Three = readonly [number, number, number];
type RunOptions = { directory: string; cacheDirectory: string; log?: (line: string) => void };

/**
 * What a kit makes of a baked rock: `levels` are the three levels' shares and `distances` where the mesh and the first two
 * of them end. The check's budget and the hull's lean and foot are the rock's own.
 */
export function rockKitSteps({ rock, triangles, levels, distances }: { rock: RockSettings; triangles: number; levels: Three; distances: Three }): RockKitSteps {
  return {
    levels: { group: "Levels of Detail", values: { "Level 1": levels[0], "Level 2": levels[1], "Level 3": levels[2] } },
    check: { group: "Check Levels", values: { Triangles: triangles, "Mesh Ends": distances[0], "Level 1 Ends": distances[1], "Level 2 Ends": distances[2] } },
    collision: { group: "Collision Mesh", values: { "Lean X": rock["Lean X"]!, "Lean Y": rock["Lean Y"]!, Bury: rock.Bury! } },
  };
}

/** Every step's group and settings for a rock. What is not named is the group's default. `bake` adds the bake's own settings. */
export function rockSteps({ bake, ...options }: { rock: RockSettings; triangles: number; bake: RockSettings; levels: Three; distances: Three }): RockSteps {
  return {
    sculpt: { group: "Bedded Rock", values: options.rock },
    simplify: { group: "Simplify Mesh", values: { Triangles: options.triangles, "Part Triangles": 16 } },
    bake: { group: "Bake Rock Surface", values: { ...bake, "Tangent Space": true } },
    ...rockKitSteps(options),
  };
}

/** Runs one step; its files land in `<directory>/<step>`. */
function runStep<Name extends string>(name: string, steps: Steps<Name>, step: Name, geometry: Record<string, GeometryInput>, options: RunOptions) {
  options.log?.(`${name}: ${steps[step].group}`);
  return runGeometryNodeGroup({ schemaVersion: 1, ...steps[step], geometry }, {
    outputDirectory: path.join(options.directory, step), baseDirectory: options.directory, cacheDirectory: options.cacheDirectory,
  });
}

/** Runs the kit's own steps on a rock's sculpt and its baked mesh. */
export async function runRockKitSteps(name: string, steps: RockKitSteps, { sculpt, bake }: Record<"sculpt" | "bake", GeometryNodesRunResult>, options: RunOptions) {
  const levels = await runStep(name, steps, "levels", { Mesh: geometryFrom(bake) }, options);
  const [check, collision] = await Promise.all([
    runStep(name, steps, "check", { Mesh: geometryFrom(bake), "Level 1": geometryFrom(levels, "Level 1"), "Level 2": geometryFrom(levels, "Level 2"), "Level 3": geometryFrom(levels, "Level 3") }, options),
    runStep(name, steps, "collision", { Mesh: geometryFrom(sculpt) }, options),
  ]);
  return { levels, check, collision };
}

/** Runs all of a rock's steps. */
export async function runRockSteps(name: string, steps: RockSteps, options: RunOptions) {
  const sculpt = await runStep(name, steps, "sculpt", {}, options);
  const simplify = await runStep(name, steps, "simplify", { Mesh: geometryFrom(sculpt) }, options);
  const bake = await runStep(name, steps, "bake", { Detailed: geometryFrom(sculpt), Mesh: geometryFrom(simplify) }, options);
  return { sculpt, simplify, bake, ...await runRockKitSteps(name, steps, { sculpt, bake }, options) };
}
