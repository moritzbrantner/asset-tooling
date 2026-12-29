// A tree's convex collision pieces (scripts/tree-collision.ts) on synthetic wood: the kits' own trees are checked in their
// Blender tests.
import { describe, expect, test } from "bun:test";
import { Document } from "@gltf-transform/core";
import { treeCollisionPieces, type WoodAxis } from "../scripts/tree-collision.ts";
import { assertCollisionPieces, collisionFit, solids } from "./tree-collision-checks.ts";

type V = [number, number, number];
type Ring = { at: V; radius: number };

/** A round tube through `rings`, across `along`, its faces outwards; `bulge` widens it by angle and ring. */
function tube(rings: Ring[], along: "up" | "out", bulge: (angle: number, ring: Ring) => number = () => 1): V[][] {
  const sides = 32;
  const point = (ring: Ring, k: number): V => {
    const angle = (2 * Math.PI * k) / sides, r = ring.radius * bulge(angle, ring);
    const [x, y, z] = ring.at;
    return along === "up" ? [x + Math.cos(angle) * r, y, z + Math.sin(angle) * r] : [x, y + Math.cos(angle) * r, z + Math.sin(angle) * r];
  };
  return rings.slice(1).flatMap((b, i) => Array.from({ length: sides }, (_, k): V[][] => {
    const a = rings[i]!;
    return [[point(a, k), point(b, k), point(b, k + 1)], [point(a, k), point(b, k + 1), point(a, k + 1)]];
  }).flat());
}

function mesh(triangles: V[][]): Document {
  const document = new Document();
  const buffer = document.createBuffer();
  const positions = document.createAccessor().setType("VEC3").setBuffer(buffer).setArray(new Float32Array(triangles.flat(2)));
  const indices = document.createAccessor().setType("SCALAR").setBuffer(buffer).setArray(new Uint32Array(triangles.length * 3).map((_, i) => i));
  const primitive = document.createPrimitive().setAttribute("POSITION", positions).setIndices(indices).setMaterial(document.createMaterial("bark"));
  document.createScene().addChild(document.createNode().setMesh(document.createMesh().addPrimitive(primitive)));
  return document;
}

const axis = (rings: Ring[]): WoodAxis => ({ points: rings.map(({ at }) => at), radii: rings.map(({ radius }) => radius) });

/** A trunk that bends, tapers from `radius` and flares at the foot, with one thick limb to the east at 3 m. */
function tree(radius: number) {
  const trunk = Array.from({ length: 40 }, (_, i): Ring => {
    const y = -0.3 + i * 0.2;
    return { at: [0.05 * y * y / 4, y, 0], radius: radius * (1 - y / 12) };
  });
  const limb = Array.from({ length: 11 }, (_, i): Ring => ({ at: [0.1 + i * 0.25, 3 + i * 0.02, 0], radius: 0.12 - i * 0.004 }));
  const flare = (angle: number, { at }: Ring) => 1 + 0.3 * Math.max(0, 1 - Math.max(0, at[1]) / 0.6) * (0.5 + 0.5 * Math.cos(4 * angle));
  const triangles = [...tube(trunk, "up", flare), ...tube(limb, "out")];
  return { document: mesh(triangles), triangles, wood: [axis(trunk), axis(limb)] };
}

describe("a tree's collision pieces", () => {
  test("lie on the bark of the trunk and the thick limb", () => {
    const { document, wood } = tree(0.35);
    const pieces = treeCollisionPieces(document, wood);
    assertCollisionPieces("tree", pieces);
    const { bare, proud } = collisionFit(document, wood, pieces, { heights: [0.2, 7] });
    expect(bare.p95).toBeLessThan(0.04);
    expect(proud.p95).toBeLessThan(0.04);
    // Out along the limb, up the whole trunk, and no more of them than its bend asks for.
    const parts = solids(pieces);
    expect(Math.max(...parts.map(({ high }) => high.x))).toBeGreaterThan(2.3);
    expect(Math.max(...parts.map(({ high }) => high.y))).toBeGreaterThan(7);
    expect(parts.length).toBeLessThan(14);
  });

  test("share their rings, so that a chain has no gap", () => {
    const { document, wood } = tree(0.35);
    const { vertices, pieces } = treeCollisionPieces(document, wood);
    const trunk = pieces.filter((piece) => piece.every((i) => vertices[i]![0] < 1.2));
    trunk.slice(1, 4).forEach((piece, i) => {
      expect(piece.slice(0, piece.length / 2)).toEqual(trunk[i]!.slice(piece.length / 2));
    });
  });

  test("leave a limb thinner than 10 cm out", () => {
    const { document, triangles, wood } = tree(0.35);
    const thin = Array.from({ length: 9 }, (_, i): Ring => ({ at: [-0.1 - i * 0.25, 2, 0], radius: 0.03 }));
    const more = treeCollisionPieces(mesh([...triangles, ...tube(thin, "out")]), [...wood, axis(thin)]);
    expect(more.pieces.length).toBe(treeCollisionPieces(document, wood).pieces.length);
  });

  test("give a trunk a body fits into a column that lets it out sideways", () => {
    const column = ({ document, wood }: ReturnType<typeof tree>) => solids(treeCollisionPieces(document, wood))
      .filter(({ low, high }) => low.y < 0 && high.y > 3.5 && high.x - low.x > 0.8);
    expect(column(tree(1.4))).toHaveLength(1);
    expect(column(tree(0.35))).toHaveLength(0);
  });

  test("need the trunk's axis inside the model", () => {
    const { document } = tree(0.35);
    expect(() => treeCollisionPieces(document, [{ points: [[5, 0, 5], [5, 3, 5]], radii: [0.3, 0.3] }])).toThrow("trunk");
  });
});
