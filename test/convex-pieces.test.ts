// What scripts/convex-pieces.ts hands its recipe, on plain shapes. The pieces themselves are checked in
// test/blender/recipes/convex-pieces.test.ts and on every rock and log in their kits' Blender tests.
import { describe, expect, test } from "bun:test";
import { closed, convexModel, surfaces } from "../scripts/convex-pieces.ts";
import { box, model, open } from "./convex-pieces-shapes.ts";

/** Whether every edge of a mesh is used once each way. */
function watertight(triangles: number[][]) {
  const edges = triangles.flatMap(([a, b, c]) => [`${a}>${b}`, `${b}>${c}`, `${c}>${a}`]);
  return new Set(edges).size === edges.length && edges.every((edge) => edges.includes(edge.split(">").reverse().join(">")));
}

describe("the model a rock's convex pieces are cut from", () => {
  test("joins corners at one place and gives the largest surface first", () => {
    const parts = surfaces(model(box([3, 0, 0], [0.2, 0.2, 0.2]), box([0, 0, 0], [2, 1, 1])));
    expect(parts.map(({ vertices, triangles }) => [vertices.length, triangles.length])).toEqual([[8, 12], [8, 12]]);
    expect(Math.max(...parts[0]!.vertices.map((p) => p[0]!))).toBe(1);
  });

  test("closes a rock's cut foot, wound as the rest", () => {
    const [rock] = surfaces(model(open([0, 0, 0], [2, 1, 1])));
    expect(watertight(rock!.triangles)).toBe(false);
    const whole = closed(rock!);
    expect(watertight(whole.triangles)).toBe(true);
    expect(whole.vertices.slice(0, 8)).toEqual(rock!.vertices);
    // A closed one stays as it is.
    expect(closed(whole)).toEqual(whole);
  });

  test("takes the loose stones that stand up and leaves the rubble a foot goes over", () => {
    const rubble = box([3, -0.1, 0], [0.4, 0.3, 0.4]), stone = box([-3, 0.1, 0], [0.6, 0.8, 0.6]);
    const { solids, stones, drawn } = convexModel(model(box([0, 0.4, 0], [2, 1, 1]), rubble, stone));
    expect(solids).toHaveLength(1);
    expect(stones).toHaveLength(1);
    expect(Math.max(...stones[0]!.map((p) => p[0]!))).toBeCloseTo(-2.7);
    expect(drawn.triangles).toHaveLength(36);
  });
});
