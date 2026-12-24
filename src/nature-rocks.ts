// The greyhaven-nature rocks as the steps of a Studio graph (asset-tooling#1305, docs/greyhaven-nature-bundle.md#rocks),
// run by src/rock-steps.ts. The kit build takes its three rocks from here, so a graph with these settings gives the same
// files.
import { Vector3 } from "three";
import { ConvexHull } from "three/examples/jsm/math/ConvexHull.js";
import { rockSteps, type RockSettings, type RockSteps } from "./rock-steps.js";

export type NatureRock = { shape: string; seed: number; size: readonly [width: number, depth: number, height: number]; triangles: number; settings: RockSettings };
/** Metres of the rock's foot below the group's ground. The kit places a rock by its lowest point, so the foot shows. */
export const NATURE_ROCK_BURY = 0.1;

/** Every step's group and settings for a rock. A small rock has no apron and no loose stones; it is sculpted on a finer
 * grid than the limestone outcrops. What is not named is the group's default. */
export function natureRockSteps({ seed, size: [width, depth, height], triangles, settings }: NatureRock, levels: readonly [number, number, number], distances: readonly [number, number, number]): RockSteps {
  return rockSteps({
    rock: { Seed: seed, Width: width, Depth: depth, Height: Number((height - NATURE_ROCK_BURY).toFixed(3)), "Lean X": 0, "Lean Y": 0, Apron: 0, Stones: 0, Bury: NATURE_ROCK_BURY, Detail: 0.02, ...settings },
    triangles, bake: { "Texture Size": 1024 }, levels, distances,
  });
}

type Vec3 = [number, number, number];
export type ConvexHullProxy = { shape: "convex-hull"; vertices: Vec3[]; triangles: Vec3[] };
const HULL_DIRECTIONS = 48;

/** `count` directions spread evenly over the sphere. */
function directions(count: number) {
  return Array.from({ length: count }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / count, r = Math.sqrt(1 - y * y), angle = i * Math.PI * (3 - Math.sqrt(5));
    return new Vector3(r * Math.cos(angle), y, r * Math.sin(angle));
  });
}

/**
 * The convex hull of `points`' support points in 48 directions, at most 48 vertices and 92 triangles, wound outward.
 * Points outside `bounds` (the game mesh's) are brought to them first: a sculpt stands a little proud of its game mesh.
 */
export function convexHullProxy(points: readonly (readonly number[])[], bounds: { min: readonly number[]; max: readonly number[] }): ConvexHullProxy {
  const inside = points.map((point) => new Vector3(...point.map((value, axis) => Number(Math.min(bounds.max[axis]!, Math.max(bounds.min[axis]!, value)).toFixed(4))) as Vec3));
  const support = [...new Set(directions(HULL_DIRECTIONS).map((direction) => inside.reduce((best, point) => (point.dot(direction) > best.dot(direction) ? point : best))))];
  const vertices: Vector3[] = [];
  const triangles = new ConvexHull().setFromPoints(support).faces.map((face) => {
    const corners = [face.edge, face.edge.next, face.edge.prev].map((edge) => edge.head().point);
    return corners.map((corner) => { if (!vertices.includes(corner)) vertices.push(corner); return vertices.indexOf(corner); }) as Vec3;
  });
  return { shape: "convex-hull", vertices: vertices.map((vertex) => vertex.toArray() as Vec3), triangles };
}
