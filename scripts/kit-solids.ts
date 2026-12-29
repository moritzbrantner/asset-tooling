// Convex solids for kit-collision.ts, in the kits' `collisionPieces` format (docs/kit-standard.md#collision). Its closed
// meshes are hollow, so a body that gets in stays in; a solid pushes it out.
import { Triangle, Vector3 } from "three";
import { ConvexHull } from "three/addons/math/ConvexHull.js";
import type { CollisionPieces } from "./tree-collision.ts";

type Vec3 = [number, number, number];
/** A stretch along an axis (metres); null leaves that end open. */
type Stretch = [number | null, number | null];
/** The hull of what a model draws within a box of its own frame is one solid. */
export type Part = { x?: Stretch; y?: Stretch; z?: Stretch };

/** How far off the shapes it stands for a solid may be (metres): two joined into one, and corners left out. */
const JOINED = 0.05, LOSS = 0.01;
/** A flatter one is no solid (metres). */
const FLAT = 0.01;
/** How far before a hull's face a corner may lie by rounding (metres). */
const SKEW = 1e-4;

const point = (v: Vector3) => v.toArray() as Vec3;

/** Outward planes and faces of the points' convex hull; none where they lie in a plane. */
function solid(points: readonly Vector3[]) {
  if (points.length < 4) return null;
  const { faces } = new ConvexHull().setFromPoints([...points]);
  // A sliver of a face has no direction to trust: its plane cuts the solid.
  const planes = faces.map(({ normal, constant }) => ({ normal, constant })).filter((plane) => points.every((p) => outside(p, [plane]) < SKEW));
  const corners = faces.map((face) => [0, 1, 2].map((i) => face.getEdge(i)!.head().point) as [Vector3, Vector3, Vector3]);
  const thin = planes.some(({ normal, constant }) => points.every((p) => constant - normal.dot(p) < FLAT));
  return faces.length < 4 || thin ? null : { planes, triangles: corners.map((c) => new Triangle(...c)), corners: [...new Set(corners.flat())] };
}

/** How far a point lies outside a solid's planes (metres), 0 or less within it. */
const outside = (p: Vector3, planes: { normal: Vector3; constant: number }[]) => Math.max(...planes.map(({ normal, constant }) => normal.dot(p) - constant));

/** The hull's corners without those that change it by less than `LOSS`: from the outermost ones, always the farthest left out. */
export function convexSolid(points: readonly Vector3[]): Vector3[] | null {
  const whole = solid(points);
  if (!whole) return null;
  const { corners } = whole;
  const kept = new Set<Vector3>();
  for (const axis of ["x", "y", "z"] as const) for (const sign of [-1, 1]) {
    kept.add(corners.reduce((best, p) => (sign * (p[axis] - best[axis]) > 0 ? p : best)));
  }
  while (kept.size < corners.length) {
    const planes = solid([...kept])?.planes;
    const off = (p: Vector3) => (planes ? outside(p, planes) : Math.min(...[...kept].map((q) => q.distanceTo(p))));
    const farthest = corners.filter((p) => !kept.has(p)).reduce((best, p) => (off(p) > off(best) ? p : best));
    if (planes && off(farthest) < LOSS) break;
    kept.add(farthest);
  }
  return [...kept];
}

/** What of a triangle lies before a plane across an axis, as a polygon. */
function cut(polygon: Vector3[], axis: "x" | "y" | "z", at: number, sign: number): Vector3[] {
  return polygon.flatMap((p, i) => {
    const q = polygon[(i + 1) % polygon.length]!;
    const [a, b] = [sign * (at - p[axis]), sign * (at - q[axis])];
    const out = a >= 0 ? [p] : [];
    if (a * b < 0) out.push(p.clone().lerp(q, a / (a - b)));
    return out;
  });
}

/** One solid a part: the hull of what of the drawn triangles lies in it. */
export function partSolids(name: string, triangles: readonly (readonly Vector3[])[], parts: readonly Part[]): Vector3[][] {
  return parts.map((part, index) => {
    const points = triangles.flatMap((triangle) => {
      let polygon = [...triangle];
      for (const axis of ["x", "y", "z"] as const) {
        const [low, high] = part[axis] ?? [null, null];
        if (low !== null) polygon = cut(polygon, axis, low, -1);
        if (high !== null) polygon = cut(polygon, axis, high, 1);
      }
      return polygon;
    });
    const made = convexSolid(points);
    if (!made) throw new Error(`${name}: part ${index} has no volume`);
    return made;
  });
}

/** A solid reaching straight down to the height `y`, for the room under it that no body can use. */
export function downTo(points: readonly Vector3[], y: number): Vector3[] {
  const made = convexSolid([...points, ...points.map((p) => new Vector3(p.x, y, p.z))]);
  if (!made) throw new Error("a filled solid has no volume");
  return made;
}

/**
 * As few solids as stand for the same shape: those that lie in another left out, and neighbours joined wherever their hull
 * stands off both by less than `JOINED`. A wall of four modules is then one box, without joints for a body to catch on.
 */
export function joinedSolids(solids: readonly Vector3[][]): Vector3[][] {
  const near = (a: Vector3[], b: Vector3[]) => (["x", "y", "z"] as const).every((axis) => {
    const [as, bs] = [a.map((p) => p[axis]), b.map((p) => p[axis])];
    return Math.min(...as) <= Math.max(...bs) + JOINED && Math.min(...bs) <= Math.max(...as) + JOINED;
  });
  const join = (a: Vector3[], b: Vector3[]): Vector3[] | null => {
    if (!near(a, b)) return null;
    const corners = convexSolid([...a, ...b]), hull = corners && solid(corners);
    const [one, other] = [solid(a)?.planes, solid(b)?.planes];
    if (!hull || !one || !other) return null;
    const steps = 12;
    for (const { a: p, b: q, c: r } of hull.triangles) for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps - i; j++) {
      const at = p.clone().multiplyScalar(1 - (i + j) / steps).addScaledVector(q, i / steps).addScaledVector(r, j / steps);
      if (Math.min(outside(at, one), outside(at, other)) > JOINED) return null;
    }
    return corners;
  };
  const out = [...solids];
  for (let i = 0; i < out.length; i++) for (let j = 0; j < out.length; j++) {
    const both = i === j ? null : join(out[i]!, out[j]!);
    if (!both) continue;
    out[Math.min(i, j)] = both;
    out.splice(Math.max(i, j), 1);
    // The joined one may fit another it did not before.
    i = -1;
    break;
  }
  return out;
}

/** Solids in the kits' own format, tenths of a millimetre apart at least. */
export function collisionPieces(solids: readonly Vector3[][]): CollisionPieces {
  const vertices: Vec3[] = [], names = new Map<string, number>();
  const pieces = solids.map((corners) => [...new Set(corners.map((corner) => {
    const at = point(corner).map((v) => Math.round(v * 1e4) / 1e4 + 0) as Vec3, key = at.join();
    if (!names.has(key)) names.set(key, vertices.push(at) - 1);
    return names.get(key)!;
  }))]);
  return { vertices, pieces };
}
