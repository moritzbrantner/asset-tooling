/**
 * The TypeScript copy of rust-kernels' `point-process-kernels` bounded-rounds priority dart throwing
 * (moritzbrantner/rust-kernels#251, #254), checked bit for bit against vectors the crate produced
 * (test/fixtures/point-process/priority-dart-throwing.json, test/point-process.test.ts).
 *
 * Every random decision is a `cellHash2` of a global integer cell, a candidate index and a fixed stream, so a point's
 * fate is a pure function of (key, parameters, density) and its neighbourhood: windows that tile a region return
 * disjoint sets whose union is the set of the whole region, in any order. Windows are half-open (`min <= p < max`).
 *
 * Only correctly rounded IEEE arithmetic and integer hashes touch the decisions, so positions match the Rust crate
 * exactly. The density callback must be a pure function of the position for chunks to agree.
 */
import { cellHash2, pcg4dInto, streamKey } from "./hash-kernels.js";

/** Hash streams are `tag << 24 | index`, as in the crate. */
export const POINT_PROCESS_TAG_DART = 3;
export const POINT_PROCESS_TAG_RANK = 8;
/** The crate's bound on candidates (cells × candidates per cell, halo included) one call may generate. */
export const POINT_PROCESS_MAX_CANDIDATES = 2 ** 26;

export const pointProcessStream = (tag: number, index: number) => ((tag << 24) | index) >>> 0;
const unit32 = (bits: number) => bits * (1 / 4_294_967_296);
const keepProbability = (value: number) => (Number.isNaN(value) ? 0 : Math.min(1, Math.max(0, value)));

export type PointWindow = { min: [number, number]; max: [number, number] };
/** A stable point identity: the generating global cell and the candidate index within it. */
export type PointId = { cell: [number, number]; k: number };
export type ProcessPoint = { id: PointId; position: [number, number] };
export type DartThrowing = {
  /** Minimum distance between accepted points. */
  radius: number;
  /** Hashed candidates per global cell of side `radius / √2`, 1..64. */
  candidatesPerCell: number;
  /** Maximum rounds, 1..64. A point's fate depends on candidates within `2 · rounds · radius`. */
  rounds: number;
};
/** The configuration measured in shader-lab#42: 4 candidates per cell and 8 rounds, ~93 % of Bridson's density. */
export const dartThrowing = (radius: number): DartThrowing => ({ radius, candidatesPerCell: 4, rounds: 8 });

/**
 * Realised density × radius² of `dartThrowing(radius)` against the constant keep probability, measured over three keys
 * on an 80 × 80 window at radius 1 (about 1 % sampling error): `[keep, realised]`, both increasing.
 */
const DART_THROWING_PACKING: readonly (readonly [number, number])[] = [
  [0, 0], [0.01, 0.0709], [0.02, 0.1272], [0.05, 0.2454], [0.1, 0.3582], [0.15, 0.415], [0.2, 0.4499], [0.3, 0.499],
  [0.4, 0.5256], [0.5, 0.5439], [0.6, 0.556], [0.7, 0.5682], [0.8, 0.5772], [0.9, 0.5837], [1, 0.5901],
];
/** The highest density × radius² `dartThrowingKeepProbability` accepts, a little below full packing (0.59). */
export const DART_THROWING_MAX_PACKING = 0.58;
/**
 * The constant keep probability that makes `dartThrowing(radius)` realise about `density` points per unit area, by
 * linear interpolation of the measured packing curve. `density × radius²` must be in [0, DART_THROWING_MAX_PACKING].
 */
export function dartThrowingKeepProbability(density: number, radius: number): number {
  const packing = density * radius ** 2;
  require(packing >= 0 && packing <= DART_THROWING_MAX_PACKING, "density");
  const i = DART_THROWING_PACKING.findIndex(([, realised]) => realised >= packing);
  if (i <= 0) return 0;
  const [k0, r0] = DART_THROWING_PACKING[i - 1]!, [k1, r1] = DART_THROWING_PACKING[i]!;
  return k0 + (k1 - k0) * (packing - r0) / (r1 - r0);
}

function require(ok: boolean, name: string) {
  if (!ok) throw new Error(`point process parameter ${name} is out of range`);
}
const contains = (w: PointWindow, x: number, y: number) => x >= w.min[0] && x < w.max[0] && y >= w.min[1] && y < w.max[1];

/**
 * The 64-bit stream keys of `tag << 24 | k` for k in 0..count, split into (low, high) words, so a hot loop can call
 * `pcg4dInto(out, x, y, low, high)` instead of `cellHash2(key, x, y, stream)` without rederiving the key per call.
 */
export function pointStreams(key: bigint, tag: number, count: number): (readonly [number, number])[] {
  return Array.from({ length: count }, (_, k) => {
    const s = streamKey(key, pointProcessStream(tag, k));
    return [Number(s & 0xffffffffn), Number((s >> 32n) & 0xffffffffn)] as const;
  });
}

/** The hashed level-of-detail rank of a point id, uniform over u32 (the crate's `Point::rank`). */
export const pointRank = (key: bigint, id: PointId) =>
  cellHash2(key, id.cell[0], id.cell[1], pointProcessStream(POINT_PROCESS_TAG_RANK, id.k))[0];

/**
 * Bounded-rounds priority dart throwing: a greedy maximal independent set by hashed priority (Blelloch, Fineman & Shun
 * 2012) over hashed candidates. Every global cell of side `radius / √2` gets `candidatesPerCell` candidates with hashed
 * priorities, kept with probability `density(position)`. In each of at most `rounds` rounds an undecided candidate is
 * accepted when no undecided conflicting candidate (closer than `radius`) beats it by `(priority, id)`, and the
 * undecided neighbours of accepted candidates are rejected. Every call evaluates the `2 · rounds · radius` halo, so
 * each window is exactly its part of the global set. Points come back sorted by id (`cell[0]`, `cell[1]`, `k`);
 * `undecided` counts window candidates still open after the last round (they are dropped).
 */
export function priorityDartThrowing(key: bigint, window: PointWindow, params: DartThrowing, density: (x: number, y: number) => number): { points: ProcessPoint[]; undecided: number } {
  require([...window.min, ...window.max].every(Number.isFinite) && window.min[0] < window.max[0] && window.min[1] < window.max[1], "window");
  const { radius, candidatesPerCell, rounds } = params;
  require(Number.isFinite(radius) && radius > 0, "radius");
  require(Number.isInteger(candidatesPerCell) && candidatesPerCell >= 1 && candidatesPerCell <= 64, "candidatesPerCell");
  require(Number.isInteger(rounds) && rounds >= 1 && rounds <= 64, "rounds");
  const halo = 2 * rounds * radius, cell = radius * Math.SQRT1_2;

  // Candidates of every cell covering the window expanded by the halo (the crate's `CellRange::covering`).
  const lo = (v: number) => Math.floor((v - halo) / cell), hi = (v: number) => Math.floor((v + halo) / cell);
  const bounds = [lo(window.min[0]), lo(window.min[1]), hi(window.max[0]), hi(window.max[1])];
  if (bounds.some((b) => !Number.isFinite(b) || Math.abs(b) > 2 ** 31 - 2)) throw new Error("point process window is too large");
  const [x0, y0, x1, y1] = bounds as [number, number, number, number];
  if ((x1 - x0 + 1) * (y1 - y0 + 1) * candidatesPerCell > POINT_PROCESS_MAX_CANDIDATES) throw new Error("point process window is too large");
  const streams = pointStreams(key, POINT_PROCESS_TAG_DART, candidatesPerCell);
  let capacity = 1024, n = 0;
  let cx = new Int32Array(capacity), cy = new Int32Array(capacity), ck = new Int32Array(capacity);
  let px = new Float64Array(capacity), py = new Float64Array(capacity), pri = new Uint32Array(capacity);
  const grow = () => {
    capacity *= 2;
    const more = <T extends Int32Array | Float64Array | Uint32Array>(a: T): T => { const b = new (a.constructor as new (n: number) => T)(capacity); b.set(a); return b; };
    cx = more(cx); cy = more(cy); ck = more(ck); px = more(px); py = more(py); pri = more(pri);
  };
  const h = new Uint32Array(4);
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) for (let k = 0; k < candidatesPerCell; k += 1) {
    const stream = streams[k]!;
    pcg4dInto(h, x >>> 0, y >>> 0, stream[0], stream[1]);
    const X = (x + unit32(h[0]!)) * cell, Y = (y + unit32(h[1]!)) * cell;
    if (unit32(h[3]!) < keepProbability(density(X, Y))) {
      if (n === capacity) grow();
      cx[n] = x; cy[n] = y; ck[n] = k; px[n] = X; py[n] = Y; pri[n] = h[2]!; n += 1;
    }
  }
  // (priority, id) order, ties broken by the global id, never by enumeration order.
  const beats = (i: number, j: number) => pri[i]! !== pri[j]! ? pri[i]! > pri[j]!
    : cx[i]! !== cx[j]! ? cx[i]! > cx[j]! : cy[i]! !== cy[j]! ? cy[i]! > cy[j]! : ck[i]! > ck[j]!;

  // Conflict graph: pairs with squared distance below radius², found through a grid of side `radius`.
  // A dense counting-sorted grid over the candidates' bucket range (one bucket ring of padding on each side).
  const bx = new Int32Array(n), by = new Int32Array(n);
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (let i = 0; i < n; i += 1) {
    const a = Math.floor(px[i]! / radius), b = Math.floor(py[i]! / radius);
    bx[i] = a; by[i] = b;
    if (a < bx0) bx0 = a; if (a > bx1) bx1 = a; if (b < by0) by0 = b; if (b > by1) by1 = b;
  }
  const bw = n === 0 ? 0 : bx1 - bx0 + 3, bh = n === 0 ? 0 : by1 - by0 + 3;
  const bucket = (i: number) => (by[i]! - by0 + 1) * bw + (bx[i]! - bx0 + 1);
  const start = new Int32Array(bw * bh + 1), members = new Int32Array(n);
  for (let i = 0; i < n; i += 1) start[bucket(i) + 1]! += 1;
  for (let b = 0; b < bw * bh; b += 1) start[b + 1]! += start[b]!;
  const fill = start.slice(0, bw * bh);
  for (let i = 0; i < n; i += 1) members[fill[bucket(i)]!++] = i;
  const r2 = radius * radius, offsets = new Int32Array(n + 1);
  let neighbours = new Int32Array(Math.max(1024, 8 * n)), edges = 0;
  for (let i = 0; i < n; i += 1) {
    const centre = bucket(i), xi = px[i]!, yi = py[i]!;
    for (let row = -1; row <= 1; row += 1) for (let column = -1; column <= 1; column += 1) {
      const b = centre + row * bw + column;
      for (let m = start[b]!, end = start[b + 1]!; m < end; m += 1) {
        const j = members[m]!, dx = px[j]! - xi, dy = py[j]! - yi;
        if (j !== i && dx * dx + dy * dy < r2) {
          if (edges === neighbours.length) { const more = new Int32Array(edges * 2); more.set(neighbours); neighbours = more; }
          neighbours[edges++] = j;
        }
      }
    }
    offsets[i + 1] = edges;
  }

  const UNDECIDED = 0, ACCEPTED = 1, REJECTED = 2;
  const state = new Uint8Array(n), now = new Int32Array(n);
  for (let round = 0; round < rounds; round += 1) {
    let count = 0;
    for (let i = 0; i < n; i += 1) {
      if (state[i] !== UNDECIDED) continue;
      let wins = true;
      for (let e = offsets[i]!, end = offsets[i + 1]!; e < end; e += 1) {
        const j = neighbours[e]!;
        if (state[j] === UNDECIDED && beats(j, i)) { wins = false; break; }
      }
      if (wins) now[count++] = i;
    }
    if (count === 0) break;
    for (let c = 0; c < count; c += 1) state[now[c]!] = ACCEPTED;
    for (let c = 0; c < count; c += 1) {
      const i = now[c]!;
      for (let e = offsets[i]!, end = offsets[i + 1]!; e < end; e += 1) if (state[neighbours[e]!] === UNDECIDED) state[neighbours[e]!] = REJECTED;
    }
  }

  let undecided = 0;
  const points: ProcessPoint[] = [];
  for (let i = 0; i < n; i += 1) {
    if (!contains(window, px[i]!, py[i]!)) continue;
    if (state[i] === ACCEPTED) points.push({ id: { cell: [cx[i]!, cy[i]!], k: ck[i]! }, position: [px[i]!, py[i]!] });
    else if (state[i] === UNDECIDED) undecided += 1;
  }
  points.sort((a, b) => a.id.cell[0] - b.id.cell[0] || a.id.cell[1] - b.id.cell[1] || a.id.k - b.id.k);
  return { points, undecided };
}
