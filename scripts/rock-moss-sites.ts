import type { Document } from "@gltf-transform/core";

// Where a moss kit `top-cap` lies on a rock (#1135): up to three sites per solid piece, measured on its finest level's
// opaque top surface, in the piece's +Y-up frame. A port of worldgen's `worldgen_scene::sites::rock_tops`
// (moritzbrantner/worldgen, docs/ivy-and-moss.md), so worldgen can read the sites instead of measuring the meshes.

type Vec3 = [number, number, number];
type Triangle = [Vec3, Vec3, Vec3];

/**
 * The moss kit's `top-cap` footprint at scale 1, as its published descriptor's bounds give it: half its width (x) and depth
 * (z), and its centre along z. The sites are measured for this cap; a rock entry declares it beside its sites.
 */
export const MOSS_TOP_CAP = { key: "moss.kit.top-cap", half: [0.41, 0.816], centreZ: 0.034 } as const;
export type MossCap = { half: readonly [number, number]; centreZ: number };

/** How far the stone may reach into a cap at most: half the moss's 4 cm tufts, so they show everywhere over it. */
const POKE = 0.02;
/** The lowest and highest a site may lie above a piece's origin: above its buried foot, low enough to be seen. */
const SITE_LOW = 0.2;
const SITE_HIGH = 6;
/** The scales tried at each site, largest first. */
const SCALES = [2.2, 1.9, 1.6, 1.3, 1, 0.8, 0.6, 0.45, 0.35];
/** The turns tried about +Y: along and across a narrow top, and both diagonals. */
const TURNS = [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4];
/** The flattest a site's plane (its normal's height) may be. */
const STEEPEST = 0.85;

/**
 * How far a cap may hang over the stone anywhere under its footprint: 3 cm, under the moss's 4 cm tufts (lower, the mat sinks
 * into rough stone and does not show), 3.5 cm on the rounded river boulders.
 */
export const mossFloat = (release: string) => (release === "river-stones" ? 0.035 : 0.03);

export type MossSite = { centre: Vec3; normal: Vec3; scale: number; turn: number };

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** The highest up-facing surface straight down at any (x, z), from triangles binned on a 0.25 m grid. */
class Surface {
  readonly min: [number, number];
  readonly cell = 0.25;
  readonly columns: number;
  readonly rows: number;
  readonly bins: number[][];

  constructor(readonly triangles: Triangle[]) {
    let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const tri of triangles) for (const p of tri) [x0, z0, x1, z1] = [Math.min(x0, p[0]), Math.min(z0, p[2]), Math.max(x1, p[0]), Math.max(z1, p[2])];
    this.min = [x0, z0];
    this.columns = Math.ceil(Math.max(x1 - x0, this.cell) / this.cell) + 1;
    this.rows = Math.ceil(Math.max(z1 - z0, this.cell) / this.cell) + 1;
    this.bins = Array.from({ length: this.columns * this.rows }, () => []);
    triangles.forEach((tri, index) => {
      const c0 = Math.max(0, Math.floor((Math.min(...tri.map((p) => p[0])) - x0) / this.cell));
      const r0 = Math.max(0, Math.floor((Math.min(...tri.map((p) => p[2])) - z0) / this.cell));
      const c1 = Math.min(this.columns - 1, Math.floor((Math.max(...tri.map((p) => p[0])) - x0) / this.cell));
      const r1 = Math.min(this.rows - 1, Math.floor((Math.max(...tri.map((p) => p[2])) - z0) / this.cell));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) this.bins[r * this.columns + c]!.push(index);
    });
  }

  extent(): [[number, number], [number, number]] {
    return [this.min, [this.min[0] + this.columns * this.cell, this.min[1] + this.rows * this.cell]];
  }

  /** The highest surface straight down at (x, z) and its normal; undefined where no ray hits. */
  top(x: number, z: number): { y: number; normal: Vec3 } | undefined {
    const ax = (x - this.min[0]) / this.cell, az = (z - this.min[1]) / this.cell;
    if (ax < 0 || az < 0) return undefined;
    const c = Math.floor(ax), r = Math.floor(az);
    if (c >= this.columns || r >= this.rows) return undefined;
    let best: { y: number; normal: Vec3 } | undefined;
    for (const index of this.bins[r * this.columns + c]!) {
      const [a, b, cc] = this.triangles[index]!;
      const v0 = [cc[0] - a[0], cc[2] - a[2]], v1 = [b[0] - a[0], b[2] - a[2]], v2 = [x - a[0], z - a[2]];
      const d00 = v0[0]! * v0[0]! + v0[1]! * v0[1]!, d01 = v0[0]! * v1[0]! + v0[1]! * v1[1]!, d11 = v1[0]! * v1[0]! + v1[1]! * v1[1]!;
      const d20 = v2[0]! * v0[0]! + v2[1]! * v0[1]!, d21 = v2[0]! * v1[0]! + v2[1]! * v1[1]!;
      const den = d00 * d11 - d01 * d01;
      if (Math.abs(den) < 1e-12) continue;
      const u = (d11 * d20 - d01 * d21) / den, v = (d00 * d21 - d01 * d20) / den;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const y = a[1] + u * (cc[1] - a[1]) + v * (b[1] - a[1]);
      if (!best || y > best.y) best = { y, normal: unit(cross(sub(b, a), sub(cc, a))) };
    }
    return best;
  }
}

/** The cap's samples at `scale`, turned by `turn` about +Y, round (x, z): 7 across, 9 along. */
function capSamples(cap: MossCap, x: number, z: number, scale: number, turn: number): [number, number][] {
  const [s, c] = [Math.sin(turn), Math.cos(turn)];
  const out: [number, number][] = [];
  for (let j = 0; j < 9; j++) for (let i = 0; i < 7; i++) {
    const u = (-1 + (2 * i) / 6) * cap.half[0] * scale;
    const w = ((-1 + (2 * j) / 8) * cap.half[1] + cap.centreZ) * scale;
    // A turn about +Y by `turn`: (u, w) -> (u cos + w sin, -u sin + w cos).
    out.push([x + u * c + w * s, z - u * s + w * c]);
  }
  return out;
}

/**
 * The plane a cap lies on at (x, z): the least-squares plane through the surface under its footprint, moved to POKE under
 * the stone's highest point there. Undefined where the footprint runs off the stone, the plane is steeper than STEEPEST, or
 * the cap would hang more than `float` over the stone.
 */
function capPlane(surface: Surface, cap: MossCap, x: number, z: number, scale: number, turn: number, float: number): MossSite | undefined {
  const samples: [number, number, number][] = [];
  for (const [px, pz] of capSamples(cap, x, z, scale, turn)) {
    const hit = surface.top(px, pz);
    if (!hit) return undefined;
    samples.push([px - x, pz - z, hit.y]);
  }
  const n = samples.length;
  const [mx, mz, mh] = [0, 1, 2].map((k) => samples.reduce((sum, p) => sum + p[k]!, 0) / n) as [number, number, number];
  let [xx, xz, zz, xh, zh] = [0, 0, 0, 0, 0];
  for (const [px, pz, h] of samples) {
    const [dx, dz, dh] = [px - mx, pz - mz, h - mh];
    xx += dx * dx; xz += dx * dz; zz += dz * dz; xh += dx * dh; zh += dz * dh;
  }
  const det = xx * zz - xz * xz;
  if (Math.abs(det) < 1e-12) return undefined;
  const a = (xh * zz - zh * xz) / det, b = (zh * xx - xh * xz) / det, c = mh - a * mx - b * mz;
  let [low, high] = [Infinity, -Infinity];
  for (const [px, pz, h] of samples) {
    const d = h - (a * px + b * pz + c);
    [low, high] = [Math.min(low, d), Math.max(high, d)];
  }
  if (high - low > POKE + float) return undefined;
  const normal = unit([-a, 1, -b]);
  return normal[1] >= STEEPEST ? { centre: [x, c + high - POKE, z], normal, scale, turn } : undefined;
}

/** Up to three sites where a moss `cap` lies: on a grid over the piece, flattest first, each at the largest scale that fits, apart. */
export function rockMossSites(document: Document, release: string, cap: MossCap = MOSS_TOP_CAP): MossSite[] {
  const triangles: Triangle[] = [];
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    if (primitive.getMaterial()?.getAlphaMode() !== "OPAQUE") continue;
    const indices = primitive.getIndices()!, positions = primitive.getAttribute("POSITION")!;
    for (let i = 0; i < indices.getCount(); i += 3) {
      const tri = [0, 1, 2].map((j) => positions.getElement(indices.getScalar(i + j), []) as Vec3) as Triangle;
      // Facing up only: the rays come straight down.
      if (cross(sub(tri[1], tri[0]), sub(tri[2], tri[0]))[1] > 1e-9) triangles.push(tri);
    }
  }
  if (!triangles.length) return [];
  const surface = new Surface(triangles);
  const [lo, hi] = surface.extent();
  const step = Math.max(Math.min(hi[0] - lo[0], hi[1] - lo[1]) / 24, 0.08);
  const candidates: [number, number, number][] = [];
  for (let z = lo[1]; z < hi[1]; z += step) for (let x = lo[0]; x < hi[0]; x += step) {
    const hit = surface.top(x, z);
    if (hit && hit.normal[1] > STEEPEST && hit.y >= SITE_LOW && hit.y <= SITE_HIGH) candidates.push([x, z, hit.normal[1]]);
  }
  // Stable: equal flatness keeps the grid's order, as Rust's sort_by does.
  candidates.sort((p, q) => q[2] - p[2]);
  const float = mossFloat(release);
  const sites: MossSite[] = [];
  let tried = 0;
  for (const [x, z] of candidates) {
    if (sites.length === 3 || tried > 160) break;
    if (sites.some((s) => Math.hypot(x - s.centre[0], z - s.centre[2]) < 1.4 * s.scale)) continue;
    tried++;
    let site: MossSite | undefined;
    for (const scale of SCALES) {
      for (const turn of TURNS) if ((site = capPlane(surface, cap, x, z, scale, turn, float))) break;
      if (site) break;
    }
    if (site) sites.push(site);
  }
  return sites;
}

/** The sites as a descriptor declares them: rounded to the millimetre (normals to 1e-4), turns in radians. */
export function mossSitesEntry(document: Document, release: string) {
  const r = (v: number, d: number) => Number(v.toFixed(d));
  return {
    mossSites: {
      cap: MOSS_TOP_CAP.key,
      sites: rockMossSites(document, release).map((s) => ({
        centre: s.centre.map((v) => r(v, 4)), normal: s.normal.map((v) => r(v, 4)), scale: s.scale, turn: r(s.turn, 4),
      })),
    },
  };
}

/** What a rock descriptor's `mossSites` means, beside its entries. */
export const MOSS_SITES_RULE = "Each solid piece's `mossSites` lists up to three sites where the moss kit's `top-cap` (`cap`) lies on its top, measured "
  + "on its finest level in the piece's frame (+Y up): `centre` is where the cap's origin goes, `normal` the plane it lies on, `turn` its turn "
  + "about +Y in radians before it is tipped onto that plane, and `scale` the largest uniform scale (0.35 to 2.2) at which it hangs nowhere "
  + "more than 3 cm over the stone (3.5 cm on river-stones) while the stone reaches at most 2 cm into it, under the moss's 4 cm tufts. "
  + "A placement may draw a cap smaller than `scale`. Pieces without a flat enough top list none.";
