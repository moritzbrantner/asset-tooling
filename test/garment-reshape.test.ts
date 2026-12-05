import { describe, expect, test } from "bun:test";
import { Document, type Primitive } from "@gltf-transform/core";
import { reshapeGarment } from "../scripts/garment-reshape.ts";

/**
 * A leather plate in the ground plane (+Y up) round a square hole that a metal stud (a pyramid) closes, and far off a
 * separate leather strap: both primitives share one vertex buffer and one morph target, like a cut Quaternius garment.
 */
function garment() {
  const document = new Document();
  const buffer = document.createBuffer();
  const points: number[][] = [
    [-1, 0, -1], [1, 0, -1], [1, 0, 1], [-1, 0, 1], // the plate's outer corners
    [-.5, 0, -.5], [.5, 0, -.5], [.5, 0, .5], [-.5, 0, .5], // its hole
    [0, .3, 0], // the stud's tip
    [5, 0, 0], [6, 0, 0], [6, 0, 1], [5, 0, 1], // the strap
  ];
  const up = (a: number, b: number, c: number) => {
    const [p, q, r] = [points[a]!, points[b]!, points[c]!];
    const normalY = (q[2]! - p[2]!) * (r[0]! - p[0]!) - (q[0]! - p[0]!) * (r[2]! - p[2]!);
    return normalY > 0 ? [a, b, c] : [a, c, b];
  };
  const leather = [0, 1, 2, 3].flatMap((i) => [...up(i, (i + 1) % 4, 4 + i), ...up((i + 1) % 4, 4 + (i + 1) % 4, 4 + i)]).concat(up(9, 10, 11), up(9, 11, 12));
  const metal = [0, 1, 2, 3].flatMap((i) => up(4 + i, 4 + (i + 1) % 4, 8));
  const accessor = (type: "VEC3", array: Float32Array) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const position = accessor("VEC3", new Float32Array(points.flat()));
  const normal = accessor("VEC3", new Float32Array(points.flatMap(() => [0, 1, 0])));
  const delta = accessor("VEC3", new Float32Array(points.flatMap(() => [0, .1, 0])));
  const target = document.createPrimitiveTarget().setAttribute("POSITION", delta);
  const mesh = document.createMesh("garment");
  for (const [zone, indices] of [["leather", leather], ["metal", metal]] as const) {
    mesh.addPrimitive(document.createPrimitive().setMaterial(document.createMaterial(zone)).setAttribute("POSITION", position).setAttribute("NORMAL", normal)
      .setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint16Array(indices)).setBuffer(buffer)).addTarget(target));
  }
  document.createScene().addChild(document.createNode("garment").setMesh(mesh));
  return { document, primitives: mesh.listPrimitives(), position, delta };
}

const triangles = (primitive: Primitive) => [...primitive.getIndices()!.getArray()!];
const everywhere = { min: [-10, -10, -10], max: [10, 10, 10] } as const;
const plate = { min: [-2, -1, -2], max: [2, 1, 2] } as const;

describe("garment reshape (#913)", () => {
  test("drops whole loose parts inside a box and nothing else", () => {
    const { document, primitives: [leather, metal] } = garment();
    const report = reshapeGarment(document, [{ op: "drop-parts", within: { min: [4, -1, -1], max: [7, 1, 2] }, note: "strap" }]);
    expect(report).toEqual([{ op: "drop-parts", note: "strap", parts: 1, removed: 2, added: 0, moved: 0 }]);
    expect(triangles(leather!).length / 3).toBe(8);
    expect(triangles(metal!).length / 3).toBe(4);
  });

  test("drops a zone from a part and closes the hole it leaves, facing like the part", () => {
    const { document, primitives: [leather, metal], position } = garment();
    const report = reshapeGarment(document, [{ op: "drop-zones", within: plate, zones: ["metal"], note: "stud" }]);
    expect(report).toEqual([{ op: "drop-zones", note: "stud", parts: 1, removed: 4, added: 2, moved: 0 }]);
    expect(triangles(metal!)).toEqual([]);
    const list = triangles(leather!);
    expect(list.length / 3).toBe(12);
    const p = (vertex: number) => position.getElement(vertex, []);
    for (let t = 30; t < list.length; t += 3) {
      const [a, b, c] = [p(list[t]!), p(list[t + 1]!), p(list[t + 2]!)];
      expect(new Set(list.slice(t, t + 3)).size).toBe(3);
      expect(list.slice(t, t + 3).every((vertex) => vertex >= 4 && vertex <= 7)).toBe(true);
      expect((b[2]! - a[2]!) * (c[0]! - a[0]!) - (b[0]! - a[0]!) * (c[2]! - a[2]!)).toBeGreaterThan(0);
    }
  });

  test("scales a part about its base with its morph offsets and leaves the rest", () => {
    const { document, position, delta } = garment();
    const report = reshapeGarment(document, [{ op: "scale-parts", within: plate, scale: [1, .5, 1], note: "smaller" }]);
    expect(report[0]!.moved).toBe(9);
    expect(position.getElement(8, [])).toEqual([0, .15000000596046448, 0]);
    expect(delta.getElement(8, [])[1]).toBeCloseTo(.05, 6);
    expect(delta.getElement(9, [])[1]).toBeCloseTo(.1, 6);
    expect(position.getElement(10, [])).toEqual([6, 0, 0]);
  });

  test("fails when an edit selects nothing", () => {
    const { document } = garment();
    expect(() => reshapeGarment(document, [{ op: "drop-parts", within: { min: [20, 0, 0], max: [21, 1, 1] }, note: "none" }])).toThrow(/no loose part/);
    expect(() => reshapeGarment(document, [{ op: "drop-zones", within: everywhere, zones: ["cloth"], note: "none" }])).toThrow(/none of cloth/);
  });
});
