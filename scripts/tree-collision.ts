// A tree's wood as a chain of convex pieces, for the consumers that let a body walk, jump or climb against it
// (docs/kit-standard.md#collision). SpeedTree does the same with capsules, from the thickest branches
// down (https://docs.unity3d.com/speedtree-modeler/manual/collision-objects.html); a capsule fits no taper or root flare, so
// these are the hulls of the bark's own cross-sections. Solid pieces push a body out that has got into one; a hollow mesh of
// the bark does not.
//
// The recipe says where the wood runs (`wood`: the axes and radii of its trunk and thick branches, from its skeleton); the
// radii here are measured on the delivered full-detail bark round those axes, so root flares, lobes and burls count as they
// are drawn. Neighbouring pieces share their ring of vertices, so a chain has no gap or step.
import type { Document } from "@gltf-transform/core";

type Vec3 = [number, number, number];
/** An axis of the wood in the delivered frame (+Y up), and the skeleton's radius at each of its points. */
export type WoodAxis = { points: number[][]; radii: number[] };
/** Convex solids: each piece is the convex hull of the `vertices` its indices name. Neighbours along the wood share vertices. */
export type CollisionPieces = { vertices: Vec3[]; pieces: number[][] };

/** The descriptor's own note on the field. */
export const COLLISION_PIECES_RULE = "Every tree also carries `collisionPieces`: `vertices` in the piece's frame and `pieces`, lists of indices into "
  + "them. Each piece is the convex hull of its vertices, a solid. They follow the bark along the trunk and the limbs where these are thicker "
  + "than about 10 cm, limbs up to 8 m above the ground, and neighbours share their vertices. Use them where a body can touch the tree, and `collisionMesh` where one shape has to do.";

/** Wood thinner than this radius is walk-through, but for a trunk's first `STANDS_IN_THE_WAY` metres. */
export const THICK = 0.05;
const STANDS_IN_THE_WAY = 2;
/** A limb needs this much thick wood outside its parent to be worth a piece (metres). */
const LIMB_LENGTH = 0.4;
/**
 * Limbs are covered up to here (metres above the ground), the trunk all the way. A 1.8 m body that jumps 1.6 m from a steep
 * bank or a boulder beside the tree reaches 6 to 7 m; all of an old tree's crown would cost ten times its trunk.
 */
const LIMBS_TO = 8;
/**
 * How far a piece's ring may lie from the bark between its two ends (metres): the chain takes the longest that does. More from
 * `OVERHEAD` up, and below `FOOT`, where a standing body's round end is not yet as wide as the body.
 */
const STRAY = 0.02, STRAY_OVERHEAD = 0.04, OVERHEAD = 3.5, STRAY_AT_FOOT = 0.05, FOOT = 0.2;
/** A trunk at least this wide (its radius, metres) gets a `heart` this high. */
const WIDE = 0.45, HEART = 4;
/** The sections measured along an axis, and the rays round each. */
const STEP = 0.1, RAYS = 48;
/** The corners of a ring by the wood's radius: a polygon's sides stay within 2 cm of the circle it stands for. */
const corners = (radius: number) => radius < 0.12 ? 6 : radius < 0.55 ? 8 : radius < 0.9 ? 12 : 24;

const sub = (a: readonly number[], b: readonly number[]): Vec3 => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const add = (a: readonly number[], b: readonly number[], share = 1): Vec3 => [a[0]! + b[0]! * share, a[1]! + b[1]! * share, a[2]! + b[2]! * share];
const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => add([0, 0, 0], a, 1 / Math.max(1e-9, Math.hypot(...a)));
const lerp = (a: readonly number[], b: readonly number[], t: number): Vec3 => add([a[0]! * (1 - t), a[1]! * (1 - t), a[2]! * (1 - t)], b, t);
const median = (values: number[]) => values.toSorted((a, b) => a - b)[values.length >> 1]!;

/** The bark's triangles by the surface they belong to: a tube of its own is one island, MTree's joined wood is one. */
export function barkIslands(document: Document): Vec3[][][] {
  const names = new Map<string, number>(), parent: number[] = [], triangles: { corners: Vec3[]; first: number }[] = [];
  const root = (i: number) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i; };
  const name = (p: Vec3) => {
    const key = p.map((v) => Math.round(v * 1e4)).join();
    let known = names.get(key);
    if (known === undefined) { names.set(key, known = parent.length); parent.push(known); }
    return known;
  };
  for (const primitive of document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())) {
    if (primitive.getMaterial()?.getAlphaMode() !== "OPAQUE") continue;
    const indices = primitive.getIndices()!, positions = primitive.getAttribute("POSITION")!;
    for (let i = 0; i < indices.getCount(); i += 3) {
      const at = [0, 1, 2].map((j) => positions.getElement<Vec3>(indices.getScalar(i + j), [0, 0, 0]));
      const [a, b, c] = at.map(name) as [number, number, number];
      parent[root(b)] = root(a);
      parent[root(c)] = root(a);
      triangles.push({ corners: at, first: a });
    }
  }
  const islands = new Map<number, Vec3[][]>();
  for (const { corners: at, first } of triangles) {
    const island = islands.get(root(first));
    if (island) island.push(at); else islands.set(root(first), [at]);
  }
  return [...islands.values()];
}

/** A place on an axis: where, which way it runs, two directions across it, and the skeleton's radius there. */
type Station = { at: Vec3; along: Vec3; u: Vec3; v: Vec3; radius: number };

/** An axis cut every `STEP` metres, across itself with its frame carried along without a twist; a trunk level, as its foot stands. */
function stations({ points, radii }: WoodAxis, trunk: boolean): Station[] {
  const lengths = points.slice(1).map((p, i) => Math.hypot(...sub(p, points[i]!)));
  const total = lengths.reduce((a, b) => a + b, 0);
  const count = Math.max(1, Math.ceil(total / STEP));
  const samples: { at: Vec3; radius: number }[] = [];
  for (let k = 0, i = 0, before = 0; k <= count; k++) {
    // Not quite at the ends, where the bark's own edge is.
    const s = Math.min(total - 0.005, Math.max(0.005, total * k / count));
    while (i < lengths.length - 1 && before + lengths[i]! < s) before += lengths[i++]!;
    const t = Math.min(1, (s - before) / Math.max(1e-9, lengths[i]!));
    samples.push({ at: lerp(points[i]!, points[i + 1]!, t), radius: radii[i]! + (radii[i + 1]! - radii[i]!) * t });
  }
  let u: Vec3 | undefined;
  return samples.map(({ at, radius }, k) => {
    // Over a radius to either side: a kink in the skeleton is a bend in the bark.
    const reach = Math.max(1, Math.round(radius / (total / count)));
    const along = trunk ? [0, 1, 0] as Vec3 : unit(sub(samples[Math.min(count, k + reach)]!.at, samples[Math.max(0, k - reach)]!.at));
    const start: Vec3 = Math.abs(along[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
    u = unit(add(u ?? start, along, -dot(u ?? start, along)));
    return { at, along, u, v: cross(along, u), radius };
  });
}

type Point = [number, number];

/** The island's cut across a station, as segments in the station's own plane about its place. */
function cut(island: Vec3[][], { at, along, u, v, radius }: Station): [Point, Point][] {
  const near = radius * 4 + 0.5;
  const segments: [Point, Point][] = [];
  for (const triangle of island) {
    const heights = triangle.map((p) => dot(sub(p, at), along));
    if (heights.every((h) => h > 0) || heights.every((h) => h <= 0)) continue;
    const ends: Point[] = [];
    for (let i = 0; i < 3; i++) {
      const [h, g] = [heights[i]!, heights[(i + 1) % 3]!];
      if (h > 0 === g > 0) continue;
      const p = sub(lerp(triangle[i]!, triangle[(i + 1) % 3]!, h / (h - g)), at);
      ends.push([dot(p, u), dot(p, v)]);
    }
    if (Math.min(...ends.map((p) => Math.hypot(...p))) < near) segments.push(ends as [Point, Point]);
  }
  return segments;
}

/** How far the cut's wall is from `middle` in each of `RAYS` directions; none where a ray leaves. */
function walls(segments: [Point, Point][], [x0, y0]: Point): (number | undefined)[] {
  const out = new Array<number | undefined>(RAYS).fill(undefined);
  for (const [[px, py], [qx, qy]] of segments) {
    const [ax, ay, bx, by] = [px - x0, py - y0, qx - x0, qy - y0];
    for (let k = 0; k < RAYS; k++) {
      const [x, y] = [Math.cos(2 * Math.PI * k / RAYS), Math.sin(2 * Math.PI * k / RAYS)];
      const [a, b] = [ax * y - ay * x, bx * y - by * x];
      if (a > 0 === b > 0) continue;
      const t = a / (a - b);
      const distance = (ax + (bx - ax) * t) * x + (ay + (by - ay) * t) * y;
      if (distance > 0 && distance < (out[k] ?? Infinity)) out[k] = distance;
    }
  }
  return out;
}

/** The middles of the cut's separate outlines. */
function outlines(segments: [Point, Point][]): Point[] {
  const parent = segments.map((_, i) => i), seen = new Map<string, number>();
  const root = (i: number) => { while (parent[i] !== i) i = parent[i]!; return i; };
  for (const [i, ends] of segments.entries()) for (const p of ends) {
    const key = p.map((c) => Math.round(c * 1e4)).join();
    const other = seen.get(key);
    if (other === undefined) seen.set(key, i); else parent[root(i)] = root(other);
  }
  const sums = new Map<number, [number, number, number]>();
  for (const [i, [a, b]] of segments.entries()) {
    const sum = sums.get(root(i)) ?? [0, 0, 0], length = Math.hypot(a[0] - b[0], a[1] - b[1]);
    sums.set(root(i), [sum[0] + (a[0] + b[0]) / 2 * length, sum[1] + (a[1] + b[1]) / 2 * length, sum[2] + length]);
  }
  return [...sums.values()].filter(([, , length]) => length > 0).map(([x, y, length]) => [x / length, y / length]);
}

/** The measured wood at a station: its middle, and the bark's distance from it in each direction. */
type Section = Station & { walls: number[] };

/**
 * The bark round an axis on one island, each section about its own middle; none where there is no wood about as wide as the
 * skeleton says. MTree's joined forks push a limb out by its parent's radius, so a limb is looked for beside its axis too,
 * nearest to where it was last.
 */
function measure(island: Vec3[][], line: Station[], trunk: boolean): (Section | null)[] {
  let last: Point = [0, 0];
  return line.map((station) => {
    const segments = cut(island, station);
    const round = (middle: Point) => {
      const found = walls(segments, middle), hits = found.filter((d) => d !== undefined);
      if (hits.length < RAYS * 0.7) return null;
      const typical = median(hits), ratio = typical / Math.max(0.01, station.radius);
      return trunk || ratio > 0.5 && ratio < 1.7 ? { typical, walls: found.map((d) => d ?? typical) } : null;
    };
    const away = (p: Point) => Math.hypot(p[0] - last[0], p[1] - last[1]);
    const places: Point[] = trunk ? [[0, 0]] : [last, ...outlines(segments).filter((p) => away(p) < 0.2 + station.radius).toSorted((a, b) => away(a) - away(b))];
    for (const place of places) {
      const first = round(place);
      if (!first) continue;
      // The middle of what is about as wide as the rest: a limb leaving here does not count.
      const middle: Point = [...place];
      first.walls.forEach((d, k) => {
        const share = Math.min(d, first.typical * 1.3) * 2 / RAYS;
        middle[0] += share * Math.cos(2 * Math.PI * k / RAYS);
        middle[1] += share * Math.sin(2 * Math.PI * k / RAYS);
      });
      const found = round(middle);
      if (!found) continue;
      if (!trunk) last = middle;
      return { ...station, at: add(add(station.at, station.u, middle[0]), station.v, middle[1]), walls: found.walls };
    }
    return null;
  });
}

type Island = { triangles: Vec3[][]; low: Vec3; high: Vec3 };

/**
 * The sections on the island the axis runs in: the one most of them find about as wide as the skeleton says. Where that one
 * ends, as at a trunk's change of bark, the next best goes on.
 */
function measured(islands: Island[], line: Station[], trunk: boolean): (Section | null)[] {
  const fits: { sections: (Section | null)[]; score: number }[] = [];
  for (const { triangles: island, low, high } of islands) {
    if (!line.some(({ at }) => at.every((v, k) => v > low[k]! - 0.3 && v < high[k]! + 0.3))) continue;
    const sections = measure(island, line, trunk);
    const score = sections.reduce((sum, s) => {
      if (!s) return sum;
      const ratio = median(s.walls) / Math.max(0.01, s.radius);
      return sum + Math.max(0, 1 - Math.abs(Math.log(ratio)));
    }, 0);
    if (score > 0) fits.push({ sections, score });
  }
  fits.sort((a, b) => b.score - a.score);
  return line.map((_, i) => fits.map(({ sections }) => sections[i]).find((s) => s) ?? null);
}

/**
 * Removes what sticks out over a short stretch only, as a limb does where it leaves: a morphological opening along the axis.
 * A flare, which only ever widens towards the ground, stays.
 */
function open(values: number[], half: number): number[] {
  const ends = 2 * half;
  const padded = [...new Array<number>(ends).fill(values[0]!), ...values, ...new Array<number>(ends).fill(values.at(-1)!)];
  const window = (list: number[], pick: (...v: number[]) => number) =>
    list.map((_, i) => pick(...list.slice(Math.max(0, i - half), i + half + 1)));
  return window(window(padded, Math.min), Math.max).slice(ends, ends + values.length);
}

type Ring = { at: Vec3; along: Vec3; points: Vec3[]; radius: number };

/** The rings of an axis's wood: the bark's outline every `STEP` metres as a polygon, without what grows out of it. */
function rings(sections: Section[], trunk: boolean): Ring[] {
  const typical = sections.map(({ walls }) => median(walls));
  const steady = open(typical, 5);
  const half = Math.max(3, Math.round(1.5 * median(steady) / STEP));
  const walls = Array.from({ length: RAYS }, (_, k) => {
    const wall = sections.map((s) => s.walls[k]!);
    return open(wall, half).map((d, i) => trunk ? d : Math.min(d, 1.4 * steady[i]!));
  });
  const n = corners(Math.max(...steady.slice(trunk ? Math.min(steady.length - 1, 10) : 0)));
  // Halfway between the polygon round a circle and the one in it, so that its sides and corners stray alike.
  const out = (1 + 1 / Math.cos(Math.PI / n)) / 2;
  return sections.map(({ at, along, u, v }, i) => ({
    at, along, radius: steady[i]!,
    points: Array.from({ length: n }, (_, k) => {
      const angle = 2 * Math.PI * k / n, wall = walls[k * RAYS / n]![i]! * out;
      return add(add(at, u, Math.cos(angle) * wall), v, Math.sin(angle) * wall);
    }),
  }));
}

/** Which of `rings` the pieces run between: from each the farthest one that keeps every ring between near the straight way. */
function ends(list: Ring[]): number[] {
  const stray = ({ at, radius }: Ring) => at[1] < FOOT ? STRAY_AT_FOOT : Math.max(at[1] < OVERHEAD ? STRAY : STRAY_OVERHEAD, 0.03 * radius);
  const kept = [0];
  while (kept.at(-1)! < list.length - 1) {
    const from = kept.at(-1)!;
    let to = from + 1;
    for (let next = from + 2; next < list.length; next++) {
      const [a, b] = [list[from]!, list[next]!];
      const straight = list.slice(from + 1, next).every((ring, i) =>
        ring.points.every((p, k) => Math.hypot(...sub(p, lerp(a.points[k]!, b.points[k]!, (i + 1) / (next - from)))) <= stray(ring)));
      if (!straight) break;
      to = next;
    }
    kept.push(to);
  }
  return kept;
}

/**
 * A column through the foot of a trunk wide enough to hold a body, inside its other pieces; none for a slimmer one. The
 * flare's pieces are flat: a body in the middle of them is nearer to the next one up or down than to the bark, and would stay
 * between them. The column's nearest way out is sideways.
 */
function heart(list: Ring[]): [Vec3[], Vec3[]] | undefined {
  const low = list.filter(({ at }) => at[1] < HEART);
  const [foot, head] = [low[0]!, low.at(-1)!];
  const room = Math.min(...low.map(({ at, points }) => {
    const off = Math.hypot(...sub(at, lerp(foot.at, head.at, (at[1] - foot.at[1]) / Math.max(1e-6, head.at[1] - foot.at[1]))));
    return Math.min(...points.map((p) => Math.hypot(...sub(p, at)))) - off;
  })) * 0.9;
  if (room < WIDE) return undefined;
  return [foot, head].map(({ at }) => Array.from({ length: 8 }, (_, k): Vec3 =>
    add(at, [Math.cos(Math.PI * k / 4) * room, 0, Math.sin(Math.PI * k / 4) * room]))) as [Vec3[], Vec3[]];
}

/** Whether a point lies in the wood of one of `axes`, or within `margin` of it. */
const inside = (point: Vec3, axes: Ring[][], margin = 0) => axes.some((axis) => axis.some(({ at, along, radius }) => {
  const d = sub(point, at), h = dot(d, along);
  return Math.abs(h) <= STEP && Math.hypot(...add(d, along, -h)) < radius + margin;
}));

/**
 * The convex pieces of a tree: along its trunk (`wood`'s first axis) and along every limb while it is thicker than `THICK`,
 * fitted to the bark of `document`, its full-detail model.
 */
export function treeCollisionPieces(document: Document, wood: readonly WoodAxis[]): CollisionPieces {
  const islands = barkIslands(document).map((triangles): Island => {
    const reach = (pick: (...v: number[]) => number) => [0, 1, 2].map((k) => triangles.reduce((best, t) => pick(best, t[0]![k]!, t[1]![k]!, t[2]![k]!), pick())) as Vec3;
    return { triangles, low: reach(Math.min), high: reach(Math.max) };
  });
  const vertices: Vec3[] = [], pieces: number[][] = [], done: Ring[][] = [];
  for (const [index, axis] of wood.entries()) {
    const trunk = index === 0;
    if (!trunk && axis.points[0]![1]! > LIMBS_TO) continue;
    const found = measured(islands, stations(axis, trunk), trunk);
    if (found.every((s) => s === null)) {
      if (trunk) throw new Error("The trunk's axis runs in none of the model's opaque surfaces");
      continue;
    }
    // Up to the first long stretch without wood; a fork can hide a section or two.
    const first = found.findIndex((s) => s !== null);
    const gap = found.findIndex((_, i) => i > first && found.slice(i, i + 5).every((s) => s === null));
    const sections = found.slice(first, gap < 0 ? undefined : gap).filter((s) => s !== null);
    let list = rings(sections, trunk);
    const thin = list.findIndex(({ at, radius }) => radius < THICK && (!trunk || at[1] > STANDS_IN_THE_WAY || radius < THICK / 4));
    if (thin >= 0) list = list.slice(0, thin);
    // Wood that has gone below the ground holds nobody up.
    const buried = trunk ? -1 : list.findIndex(({ points }) => points.every((p) => p[1] < 0));
    if (buried >= 0) list = list.slice(0, buried + 1);
    const high = trunk ? -1 : list.findIndex(({ at }) => at[1] > LIMBS_TO);
    if (high >= 0) list = list.slice(0, high);
    if (list.length < 2) continue;
    const outside = list.filter(({ points }) => points.some((p) => p[1] > 0 && !inside(p, done, 0.05))).length;
    if (!trunk && outside * STEP < LIMB_LENGTH) continue;
    // A limb shows as wood of its own a little outside its parent: its first piece starts inside.
    const [start] = list;
    if (start && !trunk && !inside(start.at, done)) {
      const back = [1, 2, 3, 4, 5].map((k) => k * STEP).find((d) => inside(add(start.at, start.along, -d), done));
      if (back) list.unshift({ ...start, at: add(start.at, start.along, -back), points: start.points.map((p) => add(p, start.along, -back)) });
    }
    done.push(list);
    const put = (points: Vec3[]) => points.map((p) => vertices.push(p.map((c) => Math.round(c * 1000) / 1000 + 0) as Vec3) - 1);
    let last: number[] | undefined;
    for (const end of ends(list)) {
      const ring = put(list[end]!.points);
      if (last) pieces.push([...last, ...ring]);
      last = ring;
    }
    const inner = trunk && heart(list);
    if (inner) pieces.push(inner.flatMap(put));
  }
  return { vertices, pieces };
}
