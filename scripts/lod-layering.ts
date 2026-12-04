// Surface queries for layered, per-part levels of detail (#907): how far a level's surface moves from LOD0's, whether an
// inner layer (the body, a tunic under a belt) comes out through an outer layer's level, and which open borders (hems,
// body-region cuts) a level keeps. Used by scripts/build-ranger-lod-parts.ts for its evidence; nothing here changes
// geometry.

/**
 * Closest point on triangle (a, b, c) to p (Ericson, Real-Time Collision Detection 5.1.5), written into `out`. Returns
 * the feature it lies on: 0 the face, 1/2/3 corner a/b/c, 4 edge ab, 5 edge ac, 6 edge bc.
 */
export function closestOnTriangle(p: ArrayLike<number>, v: ArrayLike<number>, ia: number, ib: number, ic: number, out: number[]) {
  const ax = v[ia * 3]!, ay = v[ia * 3 + 1]!, az = v[ia * 3 + 2]!;
  const abx = v[ib * 3]! - ax, aby = v[ib * 3 + 1]! - ay, abz = v[ib * 3 + 2]! - az;
  const acx = v[ic * 3]! - ax, acy = v[ic * 3 + 1]! - ay, acz = v[ic * 3 + 2]! - az;
  const apx = p[0]! - ax, apy = p[1]! - ay, apz = p[2]! - az;
  const set = (x: number, y: number, z: number, feature: number) => { out[0] = x; out[1] = y; out[2] = z; return feature; };
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return set(ax, ay, az, 1);
  const bpx = apx - abx, bpy = apy - aby, bpz = apz - abz;
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return set(ax + abx, ay + aby, az + abz, 2);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const u = d1 / (d1 - d3); return set(ax + u * abx, ay + u * aby, az + u * abz, 4); }
  const cpx = apx - acx, cpy = apy - acy, cpz = apz - acz;
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return set(ax + acx, ay + acy, az + acz, 3);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const u = d2 / (d2 - d6); return set(ax + u * acx, ay + u * acy, az + u * acz, 5); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const u = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return set(ax + abx + u * (acx - abx), ay + aby + u * (acy - aby), az + abz + u * (acz - abz), 6);
  }
  const denom = 1 / (va + vb + vc), s = vb * denom, t = vc * denom;
  return set(ax + abx * s + acx * t, ay + aby * s + acy * t, az + abz * s + acz * t, 0);
}

/**
 * The triangles of one surface (positions in metres, a triangle list) on a uniform grid whose cell is the query radius,
 * so a query visits the 27 cells around its point. Each triangle keeps its unit face normal (counter-clockwise front,
 * as glTF draws it), which signs a distance: positive in front of (outside) the surface, negative behind it.
 */
export class SurfaceGrid {
  private readonly cells = new Map<number, number[]>();
  private readonly normals: Float64Array;
  private readonly stamp: Int32Array;
  private query = 0;
  /** Position-welded vertex ids and the surface's open-border edges and vertices over them. */
  private readonly remap: Uint32Array;
  private readonly borderEdges: Set<string>;
  private readonly borderVertices: Set<number>;

  constructor(readonly positions: Float32Array, readonly indices: Uint32Array, readonly radius: number) {
    const triangles = indices.length / 3;
    this.remap = positionRemap(positions);
    const borders = openBorders(indices, this.remap);
    this.borderEdges = new Set(borders.edges);
    this.borderVertices = borders.vertices;
    this.normals = new Float64Array(triangles * 3);
    this.stamp = new Int32Array(triangles);
    for (let t = 0; t < triangles; t += 1) {
      const a = indices[t * 3]! * 3, b = indices[t * 3 + 1]! * 3, c = indices[t * 3 + 2]! * 3;
      const ux = positions[b]! - positions[a]!, uy = positions[b + 1]! - positions[a + 1]!, uz = positions[b + 2]! - positions[a + 2]!;
      const vx = positions[c]! - positions[a]!, vy = positions[c + 1]! - positions[a + 1]!, vz = positions[c + 2]! - positions[a + 2]!;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const length = Math.hypot(nx, ny, nz) || 1;
      this.normals[t * 3] = nx / length;
      this.normals[t * 3 + 1] = ny / length;
      this.normals[t * 3 + 2] = nz / length;
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (const corner of [a, b, c]) {
        x0 = Math.min(x0, positions[corner]!); x1 = Math.max(x1, positions[corner]!);
        y0 = Math.min(y0, positions[corner + 1]!); y1 = Math.max(y1, positions[corner + 1]!);
        z0 = Math.min(z0, positions[corner + 2]!); z1 = Math.max(z1, positions[corner + 2]!);
      }
      for (let x = this.cell(x0); x <= this.cell(x1); x += 1)
        for (let y = this.cell(y0); y <= this.cell(y1); y += 1)
          for (let z = this.cell(z0); z <= this.cell(z1); z += 1) {
            const key = SurfaceGrid.key(x, y, z);
            const list = this.cells.get(key);
            if (list) list.push(t);
            else this.cells.set(key, [t]);
          }
    }
  }

  private cell(value: number) {
    return Math.floor(value / this.radius);
  }

  private static key(x: number, y: number, z: number) {
    return ((x + 4096) * 8192 + (y + 4096)) * 8192 + (z + 4096);
  }

  /**
   * Distance from p to the nearest triangle within `radius`, signed by that triangle's face. Where several triangles
   * share the nearest point (an edge or a corner), the one whose face looks most directly at p decides the sign.
   * `onBorder`: the nearest point is on an open border (a hem, a cut), where a point is beside the surface rather than
   * in front of or behind it, so the sign means nothing. `null` when no triangle is within the radius.
   */
  nearest(p: ArrayLike<number>): { distance: number; signed: number; onBorder: boolean; point: number[]; triangle: number } | null {
    this.query += 1;
    const q = [0, 0, 0];
    let best = this.radius, bestAlign = -1, sign = 1, found = false, bestT = -1, bestFeature = 0;
    const bestPoint = [0, 0, 0];
    const cx = this.cell(p[0]!), cy = this.cell(p[1]!), cz = this.cell(p[2]!);
    for (let x = cx - 1; x <= cx + 1; x += 1) for (let y = cy - 1; y <= cy + 1; y += 1) for (let z = cz - 1; z <= cz + 1; z += 1) {
      const list = this.cells.get(SurfaceGrid.key(x, y, z));
      if (!list) continue;
      for (const t of list) {
        if (this.stamp[t] === this.query) continue;
        this.stamp[t] = this.query;
        const feature = closestOnTriangle(p, this.positions, this.indices[t * 3]!, this.indices[t * 3 + 1]!, this.indices[t * 3 + 2]!, q);
        const dx = p[0]! - q[0]!, dy = p[1]! - q[1]!, dz = p[2]! - q[2]!;
        const distance = Math.hypot(dx, dy, dz);
        if (distance > best + 1e-9) continue;
        const along = dx * this.normals[t * 3]! + dy * this.normals[t * 3 + 1]! + dz * this.normals[t * 3 + 2]!;
        const align = distance > 0 ? Math.abs(along) / distance : 1;
        if (distance < best - 1e-9 || align > bestAlign) {
          best = Math.min(best, distance);
          bestAlign = align;
          sign = along >= 0 ? 1 : -1;
          found = true;
          bestT = t;
          bestFeature = feature;
          bestPoint[0] = q[0]!; bestPoint[1] = q[1]!; bestPoint[2] = q[2]!;
        }
      }
    }
    return found ? { distance: best, signed: sign * best, onBorder: this.isBorder(bestT, bestFeature), point: bestPoint, triangle: bestT } : null;
  }

  /** Unit face normal of triangle `t`. */
  normal(t: number) {
    return [this.normals[t * 3]!, this.normals[t * 3 + 1]!, this.normals[t * 3 + 2]!];
  }

  /**
   * Where the line `origin + t·dir` (dir a unit vector) crosses the surface for t in [tMin, tMax] (Möller–Trumbore),
   * each `t` with the triangle it crosses. The segment must fit within the grid's query reach (|t| ≤ the radius).
   */
  crossings(origin: ArrayLike<number>, dir: ArrayLike<number>, tMin: number, tMax: number) {
    this.query += 1;
    const out: { t: number; triangle: number }[] = [];
    const lo = [0, 1, 2].map((k) => this.cell(Math.min(origin[k]! + dir[k]! * tMin, origin[k]! + dir[k]! * tMax)));
    const hi = [0, 1, 2].map((k) => this.cell(Math.max(origin[k]! + dir[k]! * tMin, origin[k]! + dir[k]! * tMax)));
    const v = this.positions;
    for (let x = lo[0]!; x <= hi[0]!; x += 1) for (let y = lo[1]!; y <= hi[1]!; y += 1) for (let z = lo[2]!; z <= hi[2]!; z += 1) {
      const list = this.cells.get(SurfaceGrid.key(x, y, z));
      if (!list) continue;
      for (const t of list) {
        if (this.stamp[t] === this.query) continue;
        this.stamp[t] = this.query;
        const a = this.indices[t * 3]! * 3, b = this.indices[t * 3 + 1]! * 3, c = this.indices[t * 3 + 2]! * 3;
        const e1x = v[b]! - v[a]!, e1y = v[b + 1]! - v[a + 1]!, e1z = v[b + 2]! - v[a + 2]!;
        const e2x = v[c]! - v[a]!, e2y = v[c + 1]! - v[a + 1]!, e2z = v[c + 2]! - v[a + 2]!;
        const px = dir[1]! * e2z - dir[2]! * e2y, py = dir[2]! * e2x - dir[0]! * e2z, pz = dir[0]! * e2y - dir[1]! * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-14) continue;
        const inv = 1 / det;
        const sx = origin[0]! - v[a]!, sy = origin[1]! - v[a + 1]!, sz = origin[2]! - v[a + 2]!;
        const u = (sx * px + sy * py + sz * pz) * inv;
        if (u < -1e-9 || u > 1 + 1e-9) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
        const w = (dir[0]! * qx + dir[1]! * qy + dir[2]! * qz) * inv;
        if (w < -1e-9 || u + w > 1 + 1e-9) continue;
        const along = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (along >= tMin && along <= tMax) out.push({ t: along, triangle: t });
      }
    }
    return out;
  }

  private isBorder(t: number, feature: number) {
    if (feature === 0) return false;
    const corner = (k: number) => this.remap[this.indices[t * 3 + k]!]!;
    if (feature <= 3) return this.borderVertices.has(corner(feature - 1));
    const [i, j] = feature === 4 ? [0, 1] : feature === 5 ? [0, 2] : [1, 2];
    const a = corner(i!), b = corner(j!);
    return this.borderEdges.has(a < b ? `${a},${b}` : `${b},${a}`);
  }
}

/** Distance from each listed point to the nearest triangle (metres; `cap` where none is closer). */
export function surfaceDistances(points: Float32Array, pointIds: Uint32Array, positions: Float32Array, indices: Uint32Array, cap: number) {
  const grid = new SurfaceGrid(positions, indices, cap);
  const out = new Float64Array(pointIds.length);
  const p = [0, 0, 0];
  for (let i = 0; i < pointIds.length; i += 1) {
    const id = pointIds[i]!;
    p[0] = points[id * 3]!;
    p[1] = points[id * 3 + 1]!;
    p[2] = points[id * 3 + 2]!;
    out[i] = grid.nearest(p)?.distance ?? cap;
  }
  return out;
}

/**
 * Each vertex's first vertex at the same position: UV and normal seams split vertices that share a position, so the
 * surface's topology (and meshoptimizer's border lock) is that of the position-welded mesh.
 */
export function positionRemap(positions: Float32Array) {
  const first = new Map<string, number>();
  const remap = new Uint32Array(positions.length / 3);
  for (let v = 0; v < remap.length; v += 1) {
    const key = `${positions[v * 3]},${positions[v * 3 + 1]},${positions[v * 3 + 2]}`;
    const seen = first.get(key);
    remap[v] = seen ?? v;
    if (seen === undefined) first.set(key, v);
  }
  return remap;
}

/** Open-border edges (used by one triangle) of a triangle list over position-welded vertices, and their vertices. */
export function openBorders(indices: Uint32Array, remap: Uint32Array) {
  const uses = new Map<string, number>();
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k += 1) {
      const a = remap[indices[t + k]!]!, b = remap[indices[t + ((k + 1) % 3)]!]!;
      if (a === b) continue;
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  }
  const edges = [...uses].filter(([, count]) => count === 1).map(([key]) => key);
  const vertices = new Set(edges.flatMap((key) => key.split(",").map(Number)));
  return { edges, vertices };
}

/** Edges of a triangle list over position-welded vertices, as sorted vertex-pair keys. */
export function edgeSet(indices: Uint32Array, remap: Uint32Array) {
  const edges = new Set<string>();
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k += 1) {
      const a = remap[indices[t + k]!]!, b = remap[indices[t + ((k + 1) % 3)]!]!;
      edges.add(a < b ? `${a},${b}` : `${b},${a}`);
    }
  }
  return edges;
}

/** One layer of a layering check: its posed positions and the triangles of the level being drawn. */
export type Layer = { positions: Float32Array; lod0: Uint32Array; level: Uint32Array };

export type LayeringResult = {
  /** Inner LOD0 vertices behind the outer LOD0 surface (not beside its open borders) within the cover radius: what LOD0 hides. */
  coveredVertices: number;
  /** Covered points tested: the inner level's covered vertices and the centroids of its fully covered triangles. */
  samples: number;
  /** Samples the levels bring out in front of the outer surface by more than the tolerance, beyond where LOD0 has them. */
  poked: number;
  maxPokeM: number;
  /** Where the deepest sample is, in the pose (metres), or null when nothing is judged. */
  worstPoint: number[] | null;
  /**
   * Samples not judged: beside an open border of the outer LOD0 surface (past a hem, neither in front of nor behind it),
   * or whose line along the outer normal meets no surface of the outer level within the cover radius of where it met
   * LOD0's (it passes beside a hem there and would measure another sheet).
   */
  unjudged: number;
};

/** A point poking through: the inner point, its projection onto the outer LOD0 surface and that triangle's corners. */
export type Poke = { inner: number[]; outer: number[]; outerCorners: number[]; depthM: number };

/**
 * Whether an inner layer comes out through an outer layer at a pair of levels. The points LOD0 hides are the inner
 * LOD0 vertices behind the outer LOD0 surface within `radius`; at the levels, those of them the inner level still
 * draws, and the centroids of its triangles whose corners are all hidden, must stay behind the outer level's surface.
 *
 * Each point is judged along one line: the face normal of the outer LOD0 surface where the point projects onto it. LOD0
 * and the level are where that line crosses each (the level's crossing nearest to LOD0's), so a double-sided garment
 * (cloth with a back face) is judged by the face that hid the point, not by whichever face happens to be nearest. A
 * poke is how far the point is in front of the level's crossing, less how far in front of LOD0's it already was
 * (source layers that touch or clip count only by how much further the levels bring them out).
 *
 * `coverage` (what LOD0 hides) may be passed in to reuse it across level pairs; pokes deeper than `collectAboveM` are
 * listed.
 */
export function layering(inner: Layer, outer: Layer, radius: number, toleranceM: number, coverage?: Uint8Array, collectAboveM = Infinity): LayeringResult & { coverage: Uint8Array; pokes: Poke[] } {
  const vertexCount = inner.positions.length / 3;
  const p = [0, 0, 0];
  const at = (positions: Float32Array, v: number) => { p[0] = positions[v * 3]!; p[1] = positions[v * 3 + 1]!; p[2] = positions[v * 3 + 2]!; return p; };
  let covered = coverage;
  if (!covered) {
    covered = new Uint8Array(vertexCount);
    const grid = new SurfaceGrid(outer.positions, outer.lod0, radius);
    for (const v of new Set(inner.lod0)) {
      const hit = grid.nearest(at(inner.positions, v));
      if (hit && hit.signed <= 0 && !hit.onBorder) covered[v] = 1;
    }
  }
  const coveredVertices = covered.reduce((sum, value) => sum + value, 0);
  if (coveredVertices === 0) return { coveredVertices, samples: 0, poked: 0, maxPokeM: 0, worstPoint: null, unjudged: 0, coverage: covered, pokes: [] };
  const reach = 2 * radius;
  const grid = new SurfaceGrid(outer.positions, outer.level, reach);
  const lod0 = outer.level === outer.lod0 ? grid : new SurfaceGrid(outer.positions, outer.lod0, reach);
  let samples = 0, poked = 0, unjudged = 0, maxPokeM = 0, worstPoint: number[] | null = null;
  const pokes: Poke[] = [];
  const test = (point: number[]) => {
    samples += 1;
    const before = lod0.nearest(point);
    if (!before || before.onBorder) { unjudged += 1; return; }
    // Along the outward normal u where the point projects, LOD0's surface crosses nearest to t = -before.signed; the
    // level's surface is its crossing nearest to LOD0's. A crossing at t puts the point -t in front of the surface.
    const u = lod0.normal(before.triangle);
    const nearestTo = (list: { t: number }[], t: number) => list.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
    const atLod0 = lod0.crossings(point, u, -reach, reach), atLevel = grid.crossings(point, u, -reach, reach);
    if (!atLod0.length || !atLevel.length) { unjudged += 1; return; }
    const t0 = nearestTo(atLod0, -before.signed).t, tLevel = nearestTo(atLevel, t0).t;
    // Further than the cover radius from LOD0's crossing is another sheet (the line passes beside a hem at the level).
    if (Math.abs(tLevel - t0) > radius) { unjudged += 1; return; }
    const poke = -tLevel - Math.max(0, -t0);
    if (poke > toleranceM) poked += 1;
    if (poke > collectAboveM) {
      pokes.push({ inner: [point[0]!, point[1]!, point[2]!], outer: [...before.point], outerCorners: [0, 1, 2].map((k) => outer.lod0[before.triangle * 3 + k]!), depthM: poke });
    }
    if (poke > maxPokeM) { maxPokeM = poke; worstPoint = [point[0]!, point[1]!, point[2]!]; }
  };
  for (const v of new Set(inner.level)) if (covered[v]) test(at(inner.positions, v));
  const centroid = [0, 0, 0];
  for (let t = 0; t < inner.level.length; t += 3) {
    const a = inner.level[t]!, b = inner.level[t + 1]!, c = inner.level[t + 2]!;
    if (!covered[a] || !covered[b] || !covered[c]) continue;
    for (let k = 0; k < 3; k += 1) centroid[k] = (inner.positions[a * 3 + k]! + inner.positions[b * 3 + k]! + inner.positions[c * 3 + k]!) / 3;
    test(centroid);
  }
  return { coveredVertices, samples, poked, maxPokeM, worstPoint, unjudged, coverage: covered, pokes };
}
