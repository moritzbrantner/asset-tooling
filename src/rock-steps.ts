// A rock as the steps of a Studio graph (docs/geometry-nodes.md#mesh-operations): Bedded Rock -> Simplify Mesh -> Bake
// Rock Surface -> Levels of Detail -> Check Levels, and Collision Mesh from the sculpt. A kit gives the settings per rock:
// src/limestone-outcrops.ts (asset-tooling#1239) and src/nature-rocks.ts (#1305).
import path from "node:path";
import { runGeometryNodeGroup, type GeometryInput, type GeometryNodeValue, type GeometryNodesRunResult } from "./geometry-nodes.js";

export type RockStep = "sculpt" | "simplify" | "bake" | "levels" | "check" | "collision";
export type RockSettings = Record<string, GeometryNodeValue>;
export type RockSteps = Record<RockStep, { group: string; values: RockSettings }>;
type Three = readonly [number, number, number];

/**
 * Every step's group and settings for a rock. What is not named is the group's default. `bake` adds the bake's own
 * settings; `levels` are the three levels' shares and `distances` where the mesh and the first two of them end.
 */
export function rockSteps({ rock, triangles, bake, levels, distances }: {
  rock: RockSettings; triangles: number; bake: RockSettings; levels: Three; distances: Three;
}): RockSteps {
  return {
    sculpt: { group: "Bedded Rock", values: rock },
    simplify: { group: "Simplify Mesh", values: { Triangles: triangles, "Part Triangles": 16 } },
    bake: { group: "Bake Rock Surface", values: { ...bake, "Tangent Space": true } },
    levels: { group: "Levels of Detail", values: { "Level 1": levels[0], "Level 2": levels[1], "Level 3": levels[2] } },
    check: { group: "Check Levels", values: { Triangles: triangles, "Mesh Ends": distances[0], "Level 1 Ends": distances[1], "Level 2 Ends": distances[2] } },
    collision: { group: "Collision Mesh", values: { "Lean X": rock["Lean X"]!, "Lean Y": rock["Lean Y"]!, Bury: rock.Bury! } },
  };
}

/** Runs a rock's steps; each step's files land in `<directory>/<step>`. */
export async function runRockSteps(name: string, steps: RockSteps, options: { directory: string; cacheDirectory: string; log?: (line: string) => void }) {
  const run = (step: RockStep, geometry: Record<string, GeometryInput>) => {
    options.log?.(`${name}: ${steps[step].group}`);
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
  return { sculpt, simplify, bake, levels, check, collision } satisfies Record<RockStep, GeometryNodesRunResult>;
}
