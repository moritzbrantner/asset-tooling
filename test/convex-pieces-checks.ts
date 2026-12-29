// How well a rock's or a log's `collisionPieces` (scripts/convex-pieces.ts) fit the model as it is drawn, for the kits'
// Blender tests and the recipe's own.
import assert from "node:assert/strict";
import type { Document } from "@gltf-transform/core";
import { Triangle, Vector3 } from "three";
import { convexModel, type ClosedMesh } from "../scripts/convex-pieces.ts";
import type { CollisionPieces } from "../scripts/tree-collision.ts";
import { depth, nearest, solids, spread, stray, vector, type Fit } from "./tree-collision-checks.ts";

const triangles = ({ vertices, triangles }: ClosedMesh) => triangles.map((t) => new Triangle(...t.map((i) => vector(vertices[i]!)) as [Vector3, Vector3, Vector3]));

/** How often a closed surface winds round a point (van Oosterom and Strackee's solid angles): 1 inside it, 0 outside. */
function windings(surface: Triangle[]): (p: Vector3) => number {
  const [a, b, c, normal] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  return (p) => {
    let angle = 0;
    for (const triangle of surface) {
      a.subVectors(triangle.a, p); b.subVectors(triangle.b, p); c.subVectors(triangle.c, p);
      const [la, lb, lc] = [a.length(), b.length(), c.length()];
      angle += 2 * Math.atan2(a.dot(normal.crossVectors(b, c)), la * lb * lc + a.dot(b) * lc + b.dot(c) * la + c.dot(a) * lb);
    }
    return angle / (4 * Math.PI);
  };
}

/**
 * Measures both ways above the ground (`low`): how far what is drawn stands out of the pieces (`bare`), the rubble the
 * pieces leave out aside, and how far the pieces' open faces stand out of what is drawn (`proud`); a hollow that `cores`
 * fill counts as drawn.
 */
export function convexFit(document: Document, pieces: CollisionPieces, { cores = [], low = 0 }: { cores?: readonly ClosedMesh[]; low?: number } = {}): Fit {
  const { solids: bodies, stones, drawn } = convexModel(document, cores);
  const parts = solids(pieces), model = triangles(drawn);
  const toModel = nearest(model), toPieces = nearest(parts.flatMap((s) => s.faces));
  const loose = stones.map((points) => solids({ vertices: points as CollisionPieces["vertices"], pieces: [points.map((_, i) => i)] })[0]!);
  const within = [...bodies, ...cores].map((body) => windings(triangles(body)));
  /** Whether `p` lies in one of `list` but for the one numbered `but`, or within `margin` of it; the boxes first. */
  const held = (p: Vector3, list: typeof parts, margin = 0, but = -1) => list.some((s, k) => k !== but
    && p.x > s.low.x - 0.01 && p.y > s.low.y - 0.01 && p.z > s.low.z - 0.01 && p.x < s.high.x + 0.01 && p.y < s.high.y + 0.01 && p.z < s.high.z + 0.01
    && depth(p, s) > -margin);
  const inside = (p: Vector3) => held(p, loose) || within.some((round) => round(p) > 0.5);
  // About as many points on a 14 m buttress as on a 3 m log.
  const reach = drawn.vertices.reduce((most, p) => Math.max(most, Math.hypot(...p)), 0), spacing = Math.max(0.1, reach / 40);
  const kept = new Set([...bodies.flatMap(({ vertices }) => vertices), ...stones.flat()].map((p) => p.join()));
  const [bare, proud]: { off: number; at: Vector3 }[][] = [[], []];
  for (const triangle of model) {
    if (!kept.has(triangle.a.toArray().join())) continue;
    for (const p of spread(triangle, spacing)) if (p.y > low) bare!.push({ off: held(p, parts) ? 0 : toPieces(p), at: p });
  }
  for (const [index, solid] of parts.entries()) for (const face of solid.faces) for (const p of spread(face, spacing)) {
    if (p.y <= low || held(p, parts, 0.002, index)) continue;
    // On the surface it does not matter which side, and which side takes longest to tell.
    const off = toModel(p), within = off > 0.02 && inside(p);
    // Deep inside, in a joint between two pieces, it is no surface anybody meets.
    if (!within || off < 0.08) proud!.push({ off: within ? 0 : off, at: p });
  }
  return { bare: stray(bare!), proud: stray(proud!) };
}

/**
 * What every rock and piece of dead wood promises of its `collisionPieces`: solids of four corners and more, no more than
 * `atMost` of them, nineteen parts in twenty of either surface within 5 cm of the other, and nowhere a body stands on air.
 */
export function assertConvexPieces(key: string, pieces: CollisionPieces, { bare, proud }: Fit, atMost: number) {
  assert.ok(pieces.pieces.length > 0 && pieces.pieces.length <= atMost, `${key}: ${pieces.pieces.length} collision pieces`);
  for (const [index, piece] of pieces.pieces.entries()) {
    assert.ok(piece.length >= 4 && new Set(piece).size === piece.length, `${key} piece ${index}: ${piece.length} corners`);
    for (const i of piece) assert.ok(pieces.vertices[i]?.length === 3, `${key} piece ${index}: vertex ${i}`);
  }
  const cm = ({ p95, most, at }: Fit["bare"]) => `${(p95 * 100).toFixed(1)} cm, at most ${(most * 100).toFixed(1)} at ${at}`;
  assert.ok(proud.p95 <= 0.05 && proud.most <= 0.2, `${key}: the pieces stand out of the model by ${cm(proud)}`);
  assert.ok(bare.p95 <= 0.05, `${key}: the model stands out of the pieces by ${cm(bare)}`);
}
