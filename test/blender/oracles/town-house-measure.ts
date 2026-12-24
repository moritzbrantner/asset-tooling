// Measures a house from its triangles, for town-house.test.ts. The same code reads the oracle, French Houses, and our group.
//
// Every side is looked at straight on, as a grid of the nearest surface (CELL metres a cell). Walls, floor lines, the
// door, relief, heights and the roof's outline come from those distances alone. Slot names are used where
// distances can't tell: a window is a patch of the glass slot, the roof is the roof slot, the oracle's loose stones and
// plants are left out, and the check that our openings are whole (`known`, `cut`) reads our wall slots.
import { readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";

export const CELL = 0.02;
const DECORATION = new Set(["House Stone", "House VertexColor", "Stone", "Planter", "Leaves", "Flowers"]), GLASS = new Set(["House WindowGlass", "Glass"]), ROOF = new Set(["House Roof", "Roof"]), WALL = new Set(["Wall", "Ground Wall"]), OURS = new Set(["Glass", "Frame", "Trim", "Door"]);
const TIMBER = new Set(["House Beam", "Trim", "Frame", "Door"]);
const HUNG = 0.15; // whatever stands further before the wall than this, such as a flower box, is looked through
const DEEP = 0.35; // whatever lies further behind the wall is not part of the side

export type House = { points: number[][]; faces: number[][]; slots: string[] };
/** A side: `u` runs right and `v` up from the grid's corner, distances grow towards the viewer. */
type View = { W: number; H: number; u0: number; v0: number; depth: Float64Array; face: Int32Array };
/** The wall of a side may stand askew by `slope` along u; `plane` is its distance at u = 0 per row. */
type Side = View & { slope: number; plane: number[]; off: (i: number, j: number) => number };
/** An opening's rectangle on its side, in metres. */
export type Opening = { side: number; storey: number; door: boolean; u0: number; u1: number; v0: number; v1: number };

export async function readHouse(glb: string): Promise<House> {
  const document = await new NodeIO().readBinary(new Uint8Array(await readFile(glb))), house: House = { points: [], faces: [], slots: [] };
  for (const primitive of document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())) {
    const position = primitive.getAttribute("POSITION")!, index = primitive.getIndices()!.getArray()!, base = house.points.length, slot = primitive.getMaterial()?.getName() ?? "";
    for (let i = 0; i < position.getCount(); i += 1) house.points.push(position.getElement(i, []));
    for (let i = 0; i < index.length; i += 3) { house.faces.push([base + index[i]!, base + index[i + 1]!, base + index[i + 2]!]); house.slots.push(slot); }
  }
  return house;
}
export function only(house: House, keep: (slot: string, face: number) => boolean): House {
  const kept = house.slots.map(keep);
  return { points: house.points, faces: house.faces.filter((_, i) => kept[i]), slots: house.slots.filter((_, i) => kept[i]) };
}

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const median = (values: number[]) => { const s = values.filter(Number.isFinite).sort((a, b) => a - b); return s[s.length >> 1] ?? NaN; };
export const quantiles = (values: number[], n: number) => { const s = [...values].sort((a, b) => a - b); return Array.from({ length: n }, (_, i) => s[Math.floor(((i + 0.5) / n) * s.length)] ?? 0); };

/** Side 0 is the front (+Z), then a quarter turn each: +X, -Z, -X. */
function look({ points, faces }: House, side: number, before?: (i: number, j: number) => number): View {
  const across = (p: number[]) => [p[0]!, -p[2]!, -p[0]!, p[2]!][side]!, towards = (p: number[]) => [p[2]!, p[0]!, -p[2]!, -p[0]!][side]!;
  const used = new Set(faces.flat());
  let u0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  for (const i of used) { const p = points[i]!; u0 = Math.min(u0, across(p)); u1 = Math.max(u1, across(p)); v1 = Math.max(v1, p[1]!); }
  const v0 = 0, W = Math.ceil((u1 - u0) / CELL), H = Math.ceil((v1 - v0) / CELL), depth = new Float64Array(W * H).fill(-Infinity), face = new Int32Array(W * H).fill(-1);
  faces.forEach((corners, f) => {
    const [a, b, c] = corners.map((i) => { const p = points[i]!; return [(across(p) - u0) / CELL - 0.5, (p[1]! - v0) / CELL - 0.5, towards(p)]; }) as [number[], number[], number[]];
    const area = (b[0]! - a[0]!) * (c[1]! - a[1]!) - (c[0]! - a[0]!) * (b[1]! - a[1]!);
    if (Math.abs(area) < 1e-9) return;
    const low = (k: number) => Math.max(0, Math.ceil(Math.min(a[k]!, b[k]!, c[k]!))), high = (k: number, most: number) => Math.min(most - 1, Math.max(a[k]!, b[k]!, c[k]!));
    for (let j = low(1); j <= high(1, H); j += 1) for (let i = low(0); i <= high(0, W); i += 1) {
      const s = ((i - a[0]!) * (c[1]! - a[1]!) - (c[0]! - a[0]!) * (j - a[1]!)) / area, t = ((b[0]! - a[0]!) * (j - a[1]!) - (i - a[0]!) * (b[1]! - a[1]!)) / area;
      if (s < -1e-9 || t < -1e-9 || s + t > 1 + 1e-9) continue;
      const d = a[2]! * (1 - s - t) + b[2]! * s + c[2]! * t, at = j * W + i;
      if (d > depth[at]! && (!before || d < before(i, j))) { depth[at] = d; face[at] = f; }
    }
  });
  return { W, H, u0, v0, depth, face };
}

/** Finds the wall: in every row the distance most cells share, those `aside` left out, once the side's own slope is taken out. */
function wallOf(view: View, slots: string[], aside: Set<string>): Side {
  const { W, H, depth, face } = view, skip = slots.map((slot) => aside.has(slot)), bins = new Uint16Array(8192);
  const common = (j: number, slope: number) => {
    const seen: number[] = [];
    let best = 0, most = 0;
    for (let i = 0; i < W; i += 1) { const d = depth[j * W + i]!; if (d === -Infinity || skip[face[j * W + i]!]) continue; const k = Math.floor((d - slope * i * CELL) * 100) + 4096; bins[k]! += 1; seen.push(k); }
    for (const k of seen) { const n = bins[k]! + bins[k + 1]!; if (n > most || (n === most && k > best)) { most = n; best = k; } }
    for (const k of seen) bins[k] = 0;
    return { most, at: (best - 4095) / 100 };
  };
  let slope = 0, most = -1;
  for (const [step, reach] of [[0.004, 0.12], [0.0005, 0.004]] as const) {
    const middle = slope;
    for (let k = -Math.round(reach / step); k <= Math.round(reach / step); k += 1) {
      let sum = 0;
      for (let j = 0; j < H; j += 5) sum += common(j, middle + k * step).most;
      if (sum > most) { most = sum; slope = middle + k * step; }
    }
  }
  const off = (i: number, j: number) => depth[j * W + i]! - slope * i * CELL;
  const plane = Array.from({ length: H }, (_, j) => {
    const { most: count, at } = common(j, slope), near: number[] = [];
    if (count * CELL <= 0.3) return NaN;
    for (let i = 0; i < W; i += 1) if (!skip[face[j * W + i]!] && Math.abs(off(i, j) - at) <= 0.0101) near.push(off(i, j));
    return median(near);
  });
  return { ...view, slope, plane, off };
}

/**
 * A side without what hangs before it. Where its wall stands is first read from the wall's own surfaces alone: a row
 * that mostly shows a flower box, which the oracle makes of its timbers' material, would else take the box for the wall
 * and let the boxes into the relief (0.3 to 2.5 % of a four-floor oracle house's cells, 22 to 34 cm out, asset-tooling#1283).
 */
function sideOf(house: House, side: number, aside: Set<string>): Side {
  const { slope, plane } = wallOf(look(house, side), house.slots, new Set([...aside, ...TIMBER])), front = plane.map((_, j) => Math.max(...plane.slice(Math.max(0, j - 12), j + 13).filter(Number.isFinite)));
  return wallOf(look(house, side, (i, j) => (front[j]! > -Infinity ? front[j]! + slope * i * CELL + HUNG : Infinity)), house.slots, aside);
}

/** The share of a row that stands at least 2 cm before what its own columns show just above and below. */
function standsOut({ W, H, plane, off }: Side, j: number) {
  const wall = plane[j]!;
  let out = 0, wide = 0;
  if (Number.isNaN(wall)) return 0;
  const near = (i: number, low: number, high: number) => {
    const column: number[] = [];
    for (let k = Math.max(0, j + low); k < Math.min(H, j + high); k += 2) if (off(i, k) > wall - 0.5) column.push(off(i, k));
    return column.length ? median(column) : -Infinity;
  };
  for (let i = 0; i < W; i += 1) {
    if (off(i, j) < wall - DEEP) continue;
    wide += 1;
    if (off(i, j) >= Math.max(near(i, -15, -5), near(i, 6, 16)) + 0.02) out += 1;
  }
  return wide * CELL > 1.5 ? out / wide : 0;
}
/** Floor lines: heights at which a band runs along more than half of all four sides together. */
function floorLines(sides: Side[]) {
  const shares = sides.map((side) => { const own = side.plane.map((_, j) => standsOut(side, j)); return own.map((_, j) => Math.max(...own.slice(Math.max(0, j - 3), j + 4))); });
  const all = shares[0]!.map((_, j) => mean(shares.map((share) => share[j] ?? 0))), found: number[] = [];
  let start = -1;
  for (let j = 0; j <= all.length; j += 1) {
    if ((all[j] ?? 0) > 0.5) { if (start < 0) start = j; } else if (start >= 0) { found.push(((start + j) / 2) * CELL); start = -1; }
  }
  return found;
}
const storeyAt = (v: number, floors: number[]) => { let storey = 0; while (storey < floors.length - 1 && v > floors[storey]!) storey += 1; return storey; };
/** The wall of every storey, which may lean, as its distance at a height. */
function storeyWalls({ plane }: Side, floors: number[]) {
  return floors.map((top, storey) => {
    const from = storey ? floors[storey - 1]! : 0.24;
    const rows = plane.map((d, j) => [(j + 0.5) * CELL, d] as const).filter(([v, d]) => Number.isFinite(d) && v > from + 0.12 && v < top - 0.12), half = rows.length >> 1;
    const lean = median(rows.slice(half).map(([v, d], i) => (d - rows[i]![1]) / (v - rows[i]![0]))), at = median(rows.map(([v, d]) => d - lean * v));
    return (v: number) => at + lean * v;
  });
}

/** Patches of marked cells, joined over gaps of up to `gap` cells, as rectangles [i0, i1, j0, j1] and their cells. */
function patches(mark: Uint8Array, W: number, H: number, gap: number) {
  const seen = new Uint8Array(W * H), found: { box: [number, number, number, number]; cells: number }[] = [];
  for (let s = 0; s < W * H; s += 1) {
    if (!mark[s] || seen[s]) continue;
    const stack = [s], box: [number, number, number, number] = [W, 0, H, 0];
    let cells = 0;
    seen[s] = 1;
    while (stack.length) {
      const q = stack.pop()!, i = q % W, j = (q - i) / W;
      cells += 1; box[0] = Math.min(box[0], i); box[1] = Math.max(box[1], i + 1); box[2] = Math.min(box[2], j); box[3] = Math.max(box[3], j + 1);
      for (let k = -gap; k <= gap; k += 1) for (const [x, y] of [[i + k, j], [i, j + k]] as const) {
        if (x >= 0 && y >= 0 && x < W && y < H && mark[y * W + x] && !seen[y * W + x]) { seen[y * W + x] = 1; stack.push(y * W + x); }
      }
    }
    found.push({ box, cells });
  }
  return found;
}

/** Measures a house. Its floor lines are found from the relief and its wall is what most cells but the glass show. Where windows fill the wall neither holds: `known` gives the floor lines of a house of ours, and only its wall slots are the wall. */
export function measureHouse(house: House, known?: number[]) {
  const body = only(house, (slot) => !DECORATION.has(slot) && !ROOF.has(slot)), roof = only(house, (slot) => ROOF.has(slot));
  const sides = [0, 1, 2, 3].map((side) => sideOf(body, side, known ? OURS : GLASS));
  const roofPoints = [...new Set(roof.faces.flat())].map((i) => roof.points[i]![1]!), roofed = roofPoints.length > 0;
  const top = (roofed ? roofPoints : body.points.map((p) => p[1]!)).reduce((m, v) => Math.max(m, v), 0), foot = roofPoints.reduce((m, v) => Math.min(m, v), top);
  // Lines above the roof's foot belong to dormers. Without any line the house is one storey up to its top.
  const lines = known ?? floorLines(sides).filter((v) => v < foot + 0.5), floors = lines.length ? lines : [foot], eave = floors.at(-1)!;
  const openings: Opening[] = [], relief: number[] = [], lengths: number[][] = [], under: number[] = [];
  /** Cells of a side below the eaves through which one looks past the wall into the house. */
  let area = 0, holes = 0, cut = 0;
  sides.forEach((view, side) => {
    const { W, H, u0, off, face } = view, walls = storeyWalls(view, floors), end = Math.min(H, Math.round(eave / CELL)), glass = new Uint8Array(W * H), deep = new Uint8Array(W * H);
    const rows: number[][] = floors.map(() => []);
    for (let j = 0; j < end; j += 1) {
      const v = (j + 0.5) * CELL, storey = storeyAt(v, floors), wall = walls[storey]!(v);
      let first = W, last = 0;
      for (let i = 0; i < W; i += 1) {
        const d = off(i, j) - wall, slot = body.slots[face[j * W + i]!] ?? "";
        if (GLASS.has(slot)) glass[j * W + i] = 1;
        else if (storey === 0 && d < -0.1 && d > -0.5) deep[j * W + i] = 1;
        if (d > -DEEP) { first = Math.min(first, i); last = Math.max(last, i); if (j >= 12) relief.push(d); }
      }
      if (last <= first || j < 12) continue;
      for (let i = first; i <= last; i += 1) if (!(off(i, j) - wall > -DEEP)) holes += 1;
      area += (last - first) * CELL * CELL;
      rows[storey]!.push((last - first + 1) * CELL);
      if (j >= end - 20 && side % 2) under.push((last - first + 1) * CELL);
    }
    lengths.push(rows.map(median));
    for (const [mark, gap, door] of [[glass, Math.round(0.12 / CELL), false], [deep, 1, true]] as const) for (const { box: [i0, i1, j0, j1], cells } of patches(mark, W, H, gap)) {
      if (i1 - i0 < 6 || j1 - j0 < 6 || (door && (cells * CELL * CELL < 0.4 || j1 - j0 < 50))) continue;
      const opening = { side, storey: storeyAt(((j0 + j1) / 2) * CELL, floors), door, u0: u0 + i0 * CELL, u1: u0 + i1 * CELL, v0: j0 * CELL, v1: j1 * CELL };
      openings.push(opening);
      // Whole: its frame stands out all round it and lies between the floor lines, and no bare wall shows within.
      const wall = (j: number) => walls[opening.storey]!((j + 0.5) * CELL), ring: boolean[] = [];
      for (let i = i0; i < i1; i += 1) for (const j of door ? [j1 + 2] : [j0 - 3, j1 + 2]) ring.push(off(i, j) - wall(j) > 0.02);
      for (let j = Math.max(12, j0); j < j1; j += 1) for (const i of [i0 - 3, i1 + 2]) ring.push(off(i, j) - wall(j) > 0.02);
      const bareWall = (a: number, b: number, c: number, d: number) => { let n = 0; for (let j = c; j < d; j += 1) for (let i = a; i < b; i += 1) if (WALL.has(body.slots[face[j * W + i]!] ?? "")) n += 1; return n; };
      const clear = opening.v1 + 0.06 < floors[opening.storey]! && (opening.storey === 0 || opening.v0 - 0.06 > floors[opening.storey - 1]!);
      const framed = ring.filter(Boolean).length > ring.length * 0.97, bare = bareWall(i0, i1, j0, j1);
      if (!clear || !framed || bare > (i1 - i0) * (j1 - j0) * 0.02) cut += 1;
    }
  });
  const depth = mean(under), share = openings.reduce((sum, o) => sum + (o.u1 - o.u0) * (o.v1 - o.v0), 0) / area;
  // The roof's outline over the wall: its width at ten heights between the eaves and the ridge, at the gable's own verge.
  let outline = Array.from({ length: 10 }, () => depth);
  if (roofed) {
    const view = look(roof, 1), verge = view.depth.reduce((m, d) => Math.max(m, d), -Infinity) - 0.6;
    outline = outline.map((_, k) => {
      const j = Math.min(view.H - 1, Math.round((eave + ((k + 0.5) / 10) * (top - eave)) / CELL));
      let first = view.W, last = 0;
      for (let i = 0; i < view.W; i += 1) if (view.depth[j * view.W + i]! > verge) { first = Math.min(first, i); last = Math.max(last, i + 1); }
      return Math.max(0, last - first) * CELL;
    });
  }
  return { floors, top, eave, lengths, area, depth, openings, share, relief, outline, holes, cut, triangles: (body.faces.length + roof.faces.length) / area };
}
export type Measured = ReturnType<typeof measureHouse>;
