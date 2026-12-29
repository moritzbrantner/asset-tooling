// How well a tree's `collisionPieces` fit its bark, for the tree kits' Blender tests and scripts/tree-collision.ts's own.
import assert from "node:assert/strict";
import type { Document } from "@gltf-transform/core";
import { Triangle, Vector3 } from "three";
import { ConvexHull } from "three/examples/jsm/math/ConvexHull.js";
import { barkIslands, type CollisionPieces, type WoodAxis } from "../scripts/tree-collision.ts";

type Solid = { planes: { normal: Vector3; constant: number }[]; faces: Triangle[]; low: Vector3; high: Vector3 };

export const vector = (p: readonly number[]) => new Vector3(p[0], p[1], p[2]);

/** Each piece as the solid a physics engine makes of it. */
export function solids({ vertices, pieces }: CollisionPieces): Solid[] {
  return pieces.map((piece) => {
    const points = piece.map((i) => vector(vertices[i]!));
    const hull = new ConvexHull().setFromPoints(points);
    const faces = hull.faces.map((face) => new Triangle(face.getEdge(0)!.head().point, face.getEdge(1)!.head().point, face.getEdge(2)!.head().point));
    const [low, high] = [points[0]!.clone(), points[0]!.clone()];
    for (const p of points) { low.min(p); high.max(p); }
    return { planes: hull.faces.map(({ normal, constant }) => ({ normal, constant })), faces, low, high };
  });
}

/** How deep a point lies in a solid (metres); negative outside it. */
export function depth(p: Vector3, { planes }: Solid): number {
  let least = Infinity;
  for (const { normal, constant } of planes) least = Math.min(least, constant - normal.dot(p));
  return least;
}

/** Points spread over a triangle, about `spacing` apart. */
export function* spread({ a, b, c }: Triangle, spacing: number): Generator<Vector3> {
  const n = Math.max(1, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / spacing));
  for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) {
    const [s, t] = [(i + 1 / 3) / n, (j + 1 / 3) / n];
    yield a.clone().multiplyScalar(1 - s - t).addScaledVector(b, s).addScaledVector(c, t);
  }
}

/** The distance beyond which a point counts as this far off (metres). */
const FAR = 0.5;

/** The distance from a point to the nearest of `triangles`, up to `FAR`. */
export function nearest(triangles: Triangle[]): (p: Vector3) => number {
  const cells = new Map<string, Triangle[]>();
  const cell = (v: number) => Math.floor(v / FAR);
  for (const triangle of triangles) {
    const { a, b, c } = triangle;
    const [low, high] = [a.clone().min(b).min(c), a.clone().max(b).max(c)];
    for (let x = cell(low.x) - 1; x <= cell(high.x) + 1; x++) for (let y = cell(low.y) - 1; y <= cell(high.y) + 1; y++) for (let z = cell(low.z) - 1; z <= cell(high.z) + 1; z++) {
      const key = `${x},${y},${z}`;
      const list = cells.get(key);
      if (list) list.push(triangle); else cells.set(key, [triangle]);
    }
  }
  const at = new Vector3();
  return (p) => Math.min(FAR, ...(cells.get(`${cell(p.x)},${cell(p.y)},${cell(p.z)}`) ?? []).map((t) => t.closestPointToPoint(p, at).distanceTo(p)));
}

export type Stray = { p95: number; most: number; at: number[] };
export type Fit = {
  /** How far the bark stands out of the pieces (metres): how deep a body's surface can get into what is drawn. */
  bare: Stray;
  /** How far the pieces stand off the bark (metres): how far away a body is stopped. */
  proud: Stray;
};

export function stray(list: { off: number; at: Vector3 }[]): Stray {
  const sorted = list.toSorted((a, b) => a.off - b.off);
  const at = sorted.at(-1)?.at ?? new Vector3();
  return { p95: sorted[Math.floor(sorted.length * 0.95)]?.off ?? 0, most: sorted.at(-1)?.off ?? 0, at: at.toArray().map((v) => Math.round(v * 100) / 100) };
}

/**
 * Measures both ways between `heights` (by default as far up as the limbs have pieces), on the wood the pieces cover: the bark
 * round the stretches of `wood` that are at least `thick`, less what lies within other wood.
 */
export function collisionFit(document: Document, wood: readonly WoodAxis[], pieces: CollisionPieces, { heights = [0, 7.5], thick = 0.08 }: { heights?: [number, number]; thick?: number } = {}): Fit {
  const parts = solids(pieces);
  const bark = barkIslands(document).flat().map((t) => new Triangle(...t.map(vector) as [Vector3, Vector3, Vector3]));
  const toBark = nearest(bark), toPieces = nearest(parts.flatMap((s) => s.faces));
  const [low, high] = heights;
  const axes = wood.map(({ points, radii }) => ({ points: points.map(vector), radii }));
  // The bark that is wood's own: nearest to a stretch of an axis thick enough, at about the skeleton's radius of it.
  const own = (p: Vector3) => {
    let best = { gap: Infinity, radius: 0, end: false };
    for (const [index, { points, radii }] of axes.entries()) for (let i = 0; i + 1 < points.length; i++) {
      const d = points[i + 1]!.clone().sub(points[i]!);
      const t = Math.min(1, Math.max(0, p.clone().sub(points[i]!).dot(d) / Math.max(1e-12, d.lengthSq())));
      const radius = radii[i]! + (radii[i + 1]! - radii[i]!) * t;
      const gap = Math.abs(p.distanceTo(points[i]!.clone().addScaledVector(d, t)) - radius);
      if (gap < best.gap) best = { gap, radius, end: index > 0 && i + 2 === points.length && t === 1 };
    }
    return best.radius >= thick && !best.end && best.gap < Math.max(0.04, best.radius / 2);
  };
  const [bare, proud]: { off: number; at: Vector3 }[][] = [[], []];
  for (const triangle of bark) for (const p of spread(triangle, 0.1)) {
    if (p.y < low || p.y > high || parts.some((s) => depth(p, s) > 0) || !own(p)) continue;
    bare!.push({ off: toPieces(p), at: p });
  }
  for (const [index, solid] of parts.entries()) for (const face of solid.faces) for (const p of spread(face, 0.1)) {
    if (p.y < low || p.y > high || parts.some((other, k) => k !== index && depth(p, other) > -0.002)) continue;
    proud!.push({ off: toBark(p), at: p });
  }
  return { bare: stray(bare!), proud: stray(proud!) };
}

/** What every tree kit promises of its `collisionPieces`. */
export function assertCollisionPieces(key: string, pieces: CollisionPieces) {
  assert.ok(pieces.pieces.length > 0, `${key}: has collision pieces`);
  for (const [index, piece] of pieces.pieces.entries()) {
    assert.ok(piece.length >= 12 && piece.length <= 48, `${key} piece ${index}: ${piece.length} vertices`);
    for (const i of piece) assert.ok(pieces.vertices[i]?.length === 3, `${key} piece ${index}: vertex ${i}`);
  }
  const high = pieces.vertices.map(([, y]) => y);
  assert.ok(pieces.pieces[0]!.some((i) => high[i]! < -0.1) && Math.max(...high) > 0.9, `${key}: runs from below the ground up the trunk`);
}

/**
 * The fit every tree kit promises (metres): nineteen parts in twenty of the pieces' surface and of the bark lie within
 * `near` of the other. What the pieces leave out (thinner branches, a burl) or cut across (the folds of a root flare, a fork's
 * collar) stands farther off.
 */
export function assertCollisionFit(key: string, { bare, proud }: Fit, near = 0.05) {
  const cm = ({ p95, most, at }: Stray) => `${(p95 * 100).toFixed(1)} cm, at most ${(most * 100).toFixed(1)} at ${at}`;
  assert.ok(proud.p95 <= 0.05 && proud.most <= 0.3, `${key}: the pieces stand off the bark by ${cm(proud)}`);
  assert.ok(bare.p95 <= near, `${key}: the bark stands out of the pieces by ${cm(bare)}`);
}
