// The TypeScript copy of rust-kernels' priority dart throwing reproduces the crate bit for bit.
// test/fixtures/point-process/priority-dart-throwing.json was printed by the crate's `priority_dart_throwing` at
// rust-kernels main fdf6efe (point-process-kernels, rust-kernels#254); regenerate it there when the crate changes.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { dartThrowing, dartThrowingKeepProbability, pointRank, priorityDartThrowing, type PointWindow } from "../src/point-process.ts";

const vectors = JSON.parse(readFileSync(path.join(import.meta.dir, "fixtures", "point-process", "priority-dart-throwing.json"), "utf8"));
const densities: Record<string, (x: number, y: number) => number> = { one: () => 1, quarter: () => 0.25, step: (x) => (x < 12 ? 0.2 : 1) };

describe("priority dart throwing (TypeScript copy of point-process-kernels)", () => {
  test("reproduces the crate's points, ids, ranks and undecided counts bit for bit", () => {
    expect(vectors.cases.length).toBe(4);
    for (const c of vectors.cases) {
      const key = BigInt(c.key);
      const out = priorityDartThrowing(key, { min: c.min, max: c.max }, { radius: c.radius, candidatesPerCell: c.candidatesPerCell, rounds: c.rounds }, densities[c.density]!);
      expect(out.undecided).toBe(c.undecided);
      expect(out.points.map((p) => ({ cell: p.id.cell, k: p.id.k, position: p.position, rank: pointRank(key, p.id) }))).toEqual(c.points);
    }
  });

  test("tiled windows in any order union to the whole window with no spacing violations", () => {
    const key = 0xdecafn, params = dartThrowing(0.9), whole: PointWindow = { min: [-6, -4], max: [6, 8] };
    const all = priorityDartThrowing(key, whole, params, () => 1).points;
    const tiles: PointWindow[] = [];
    for (const x of [-6, 0]) for (const y of [-4, 2]) tiles.push({ min: [x, y], max: [x + 6, y + 6] });
    const forward = tiles.flatMap((t) => priorityDartThrowing(key, t, params, () => 1).points);
    const backward = [...tiles].reverse().flatMap((t) => priorityDartThrowing(key, t, params, () => 1).points);
    const sort = (ps: typeof all) => [...ps].sort((a, b) => a.id.cell[0] - b.id.cell[0] || a.id.cell[1] - b.id.cell[1] || a.id.k - b.id.k);
    expect(sort(forward)).toEqual(all);
    expect(sort(backward)).toEqual(all);
    for (let i = 0; i < all.length; i += 1) for (let j = i + 1; j < all.length; j += 1) {
      expect(Math.hypot(all[i]!.position[0] - all[j]!.position[0], all[i]!.position[1] - all[j]!.position[1])).toBeGreaterThanOrEqual(0.9);
    }
    // The measured configuration packs densely: well above single-pass Matérn II (~0.36 / r²).
    expect(all.length / 144).toBeGreaterThan(0.5 / 0.81);
  });

  test("the calibrated keep probability realises the requested density within a few percent", () => {
    for (const [density, radius] of [[0.1, 1], [1.2, 0.6], [0.45, 1], [0.58, 1]] as const) {
      const keep = dartThrowingKeepProbability(density, radius), side = 60;
      const n = priorityDartThrowing(0x5eedn, { min: [0, 0], max: [side, side] }, dartThrowing(radius), () => keep).points.length;
      expect(Math.abs(n / side ** 2 - density) / density).toBeLessThan(0.05);
    }
    expect(dartThrowingKeepProbability(0, 1)).toBe(0);
    expect(() => dartThrowingKeepProbability(0.6, 1)).toThrow(/density/);
  });

  test("rejects invalid parameters and windows too large for one call", () => {
    const w: PointWindow = { min: [0, 0], max: [1, 1] };
    expect(() => priorityDartThrowing(1n, w, { radius: 0, candidatesPerCell: 4, rounds: 8 }, () => 1)).toThrow(/radius/);
    expect(() => priorityDartThrowing(1n, w, { radius: 1, candidatesPerCell: 65, rounds: 8 }, () => 1)).toThrow(/candidatesPerCell/);
    expect(() => priorityDartThrowing(1n, w, { radius: 1, candidatesPerCell: 4, rounds: 0 }, () => 1)).toThrow(/rounds/);
    expect(() => priorityDartThrowing(1n, { min: [0, 0], max: [0, 1] }, dartThrowing(1), () => 1)).toThrow(/window/);
    expect(() => priorityDartThrowing(1n, { min: [0, 0], max: [1e5, 1e5] }, dartThrowing(0.01), () => 1)).toThrow(/too large/);
  });
});
