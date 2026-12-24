// The skeleton of a tree mesh, recovered from its triangles alone, for test/blender/oracles/tree.test.ts. It reads one
// merged surface and a set of closed tubes the same way and knows nothing of how the mesh was made.
//
// Every connected part is sliced where the walking distance over its surface from its foot passes each multiple of
// STEP. A slice falls into loops, one per limb; loops of neighbouring slices that share surface are joined, which gives
// a tree of loops. At a fork the thicker limb goes on and the others are branches of the next level. A part that does
// not stand on the ground starts where it is deepest inside a part already placed; one that is inside none floats.
import { readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";

type Vec = [number, number, number];
const BASE = 0.3; // metres from its parent's surface over which a limb's direction is taken
const add = (a: Vec, b: Vec, k = 1): Vec => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const size = (a: Vec) => Math.hypot(...a);
const unit = (a: Vec): Vec => { const n = size(a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
const between = (a: Vec, b: Vec, t: number): Vec => add(a, sub(b, a), t);

export type TreeMesh = { points: Vec[]; faces: [number, number, number][] };
/** A limb: its axis outside its parent, from base to tip, with the radius at each point. `reach` is its length from the parent's axis. */
export type Limb = {
  level: number; parent: Limb | undefined; axis: Vec[]; radii: number[]; length: number; reach: number;
  /** Where it leaves its parent: metres along the parent, the height, the parent's radius and direction there. */
  at: number; height: number; parentRadius: number; parentDirection: Vec;
  /** The axis with its hidden start inside the parent, where a tube of its own begins. */
  core: Core;
};
type Core = { axis: Vec[]; radii: number[]; middle: Vec; reach: number; thickest: number };
/** `rings`: per part, the radius of each ring of vertices, counted in edges from the part's foot. A tube's rings are its own. */
export type Skeleton = { limbs: Limb[]; rings: number[][]; floating: number; parts: number; openEdges: number; exposed: { height: number; area: number }[] };

/** The GLB's triangles with vertices at one place welded; y is up. */
export async function readTree(glb: string): Promise<TreeMesh> {
  const document = await new NodeIO().readBinary(new Uint8Array(await readFile(glb)));
  const ids = new Map<string, number>(), points: Vec[] = [], faces: TreeMesh["faces"] = [];
  for (const primitive of document.getRoot().listMeshes().flatMap((made) => made.listPrimitives())) {
    const position = primitive.getAttribute("POSITION")!, index = primitive.getIndices()!.getArray()!;
    const own = Array.from({ length: position.getCount() }, (_, i) => {
      const point = position.getElement(i, []) as Vec, key = point.join();
      return ids.get(key) ?? (ids.set(key, points.length), points.push(point) - 1);
    });
    for (let i = 0; i < index.length; i += 3) {
      const face = [own[index[i]!]!, own[index[i + 1]!]!, own[index[i + 2]!]!] as [number, number, number];
      if (new Set(face).size === 3) faces.push(face);
    }
  }
  return { points, faces };
}

function sets(count: number) {
  const parent = Array.from({ length: count }, (_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i; };
  return { find, join: (a: number, b: number) => { parent[find(a)] = find(b); }, more: () => parent.push(parent.length) - 1 };
}

/** Walking distances from `starts` along the edges. */
function walk(points: Vec[], near: Map<number, number>[], starts: [number, number][]) {
  const distance = new Map<number, number>(), heap: [number, number][] = [];
  const push = (item: [number, number]) => {
    let i = heap.push(item) - 1;
    while (i && heap[(i - 1) >> 1]![0] > heap[i]![0]) { const up = (i - 1) >> 1; [heap[up], heap[i]] = [heap[i]!, heap[up]!]; i = up; }
  };
  const pop = () => {
    const top = heap[0]!, last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        let least = i;
        for (const child of [2 * i + 1, 2 * i + 2]) if (child < heap.length && heap[child]![0] < heap[least]![0]) least = child;
        if (least === i) break;
        [heap[least], heap[i]] = [heap[i]!, heap[least]!]; i = least;
      }
    }
    return top;
  };
  for (const [at, from] of starts) push([from, at]);
  while (heap.length) {
    const [d, at] = pop();
    if (distance.has(at)) continue;
    distance.set(at, d);
    for (const [to, length] of near[at]!) if (!distance.has(to)) push([d + length, to]);
  }
  return distance;
}

type Loop = { level: number; centre: Vec; area: Vec; weight: number; below: Loop | undefined; above: Loop[]; tip: Vec; far: number; radius: number; open: boolean };

/** The loops of one part, linked from its foot outwards. */
function slice(mesh: TreeMesh, faces: TreeMesh["faces"], distance: Map<number, number>, step: number): Loop[] {
  const { points } = mesh, band = (v: number) => Math.floor(distance.get(v)! / step);
  const joined = sets(0), key = new Map<string, number>(), loops = new Map<number, Loop>();
  const crossing = (a: number, b: number, level: number) => {
    const name = `${Math.min(a, b)},${Math.max(a, b)},${level}`;
    return key.get(name) ?? (key.set(name, joined.more()), key.get(name)!);
  };
  // Crossing k of an edge lies at distance k * step, between bands k - 1 and k.
  const pieces: { at: number; level: number; from: Vec; to: Vec }[] = [];
  for (const face of faces) {
    const [low, mid, high] = [...face].sort((a, b) => distance.get(a)! - distance.get(b)! || a - b) as [number, number, number];
    const even = (face.indexOf(mid) - face.indexOf(low) + 3) % 3 === 1;
    for (let level = band(low) + 1; level <= band(high); level += 1) {
      const place = (a: number, b: number) => between(points[a]!, points[b]!, (level * step - distance.get(a)!) / (distance.get(b)! - distance.get(a)! || 1));
      const long = crossing(low, high, level), [a, b] = level <= band(mid) ? [low, mid] : [mid, high];
      const short = crossing(a, b, level);
      joined.join(long, short);
      const [from, to] = even ? [place(low, high), place(a, b)] : [place(a, b), place(low, high)];
      pieces.push({ at: long, level, from, to });
    }
  }
  const gaps = new Map<Loop, Vec>(); // a slice through an open end does not close
  for (const { at, level, from, to } of pieces) {
    const id = joined.find(at), loop = loops.get(id) ?? { level, centre: [0, 0, 0], area: [0, 0, 0], weight: 0, below: undefined, above: [], tip: [0, 0, 0], far: 0, radius: 0, open: false } satisfies Loop;
    loops.set(id, loop);
    const length = size(sub(to, from));
    loop.centre = add(loop.centre, add(from, to), length / 2);
    loop.area = add(loop.area, cross(from, to), 0.5);
    loop.weight += length;
    gaps.set(loop, add(gaps.get(loop) ?? [0, 0, 0], sub(to, from)));
  }
  for (const [loop, gap] of gaps) loop.open = size(gap) > loop.weight * 1e-3;
  for (const loop of loops.values()) loop.centre = loop.weight ? [loop.centre[0] / loop.weight, loop.centre[1] / loop.weight, loop.centre[2] / loop.weight] : loop.centre;

  // The surface between two slices: its pieces join the loops at their lower and upper rims.
  const patch = sets(0), lower = new Map<Loop, number>(), upper = new Map<Loop, number>(), corner = new Map<number, number>();
  const item = <K>(map: Map<K, number>, k: K) => map.get(k) ?? (map.set(k, patch.more()), map.get(k)!);
  const farthest = new Map<Loop, { d: number; at: Vec }>();
  for (const face of faces) for (let k = 0; k < 3; k += 1) {
    let [a, b] = [face[k]!, face[(k + 1) % 3]!];
    if (distance.get(a)! > distance.get(b)!) [a, b] = [b, a];
    let last = item(corner, a);
    for (let level = band(a) + 1; level <= band(b); level += 1) {
      const loop = loops.get(joined.find(crossing(a, b, level)))!;
      patch.join(last, item(upper, loop));
      last = item(lower, loop);
    }
    patch.join(last, item(corner, b));
  }
  const bottoms = new Map<number, Loop>();
  for (const [loop, id] of lower) { const at = patch.find(id), other = bottoms.get(at); if (!other || size(loop.area) > size(other.area)) bottoms.set(at, loop); }
  for (const [loop, id] of upper) { const below = bottoms.get(patch.find(id)); if (below) { loop.below = below; below.above.push(loop); } }
  for (const [v, id] of corner) {
    const loop = bottoms.get(patch.find(id)), d = distance.get(v)!;
    if (loop && d > (farthest.get(loop)?.d ?? -1)) farthest.set(loop, { d, at: points[v]! });
  }
  const all = [...loops.values()].sort((a, b) => b.level - a.level);
  for (const loop of all) {
    const own = farthest.get(loop) ?? { d: loop.level * step, at: loop.centre };
    [loop.far, loop.tip] = [own.d, own.at];
    for (const above of loop.above) if (above.far > loop.far) [loop.far, loop.tip] = [above.far, above.tip];
    const ahead = loop.above.reduce<Loop | undefined>((best, next) => (!best || next.weight > best.weight ? next : best), undefined);
    const from = !loop.below || (ahead && loop.below.above.length > 1) ? loop : loop.below;
    const direction = unit(sub(ahead ? ahead.centre : loop.tip, from.centre));
    // The loop's shadow along the limb is the limb's cross-section, however slanted the slice.
    loop.radius = Math.sqrt(Math.abs(dot(loop.area, direction)) / Math.PI);
  }
  return all.reverse();
}

/** The flat round faces of a part: the ends of a tube. A thin one is flat only up to the rounding of its points. */
function flats({ points }: TreeMesh, faces: TreeMesh["faces"]): number[][] {
  const normal = faces.map(([a, b, c]) => unit(cross(sub(points[b]!, points[a]!), sub(points[c]!, points[a]!)))), edge = new Map<string, number>(), same = sets(faces.length);
  for (const [i, face] of faces.entries()) face.forEach((a, k) => {
    const b = face[(k + 1) % 3]!, key = `${Math.min(a, b)},${Math.max(a, b)}`, other = edge.get(key);
    if (other === undefined) edge.set(key, i);
    else if (dot(normal[i]!, normal[other]!) > 0.995) same.join(i, other);
  });
  const found = new Map<number, Set<number>>();
  for (const [i, face] of faces.entries()) { const id = same.find(i); found.set(id, found.get(id) ?? new Set()); for (const v of face) found.get(id)!.add(v); }
  return [...found.values()].map((flat) => [...flat]).filter((flat) => {
    // Straight sides are flat too, but long: their points are not all as far from the middle.
    const middle = flat.reduce((sum, v) => add(sum, points[v]!, 1 / flat.length), [0, 0, 0] as Vec), out = flat.map((v) => size(sub(points[v]!, middle)));
    return flat.length > 5 && Math.max(...out) < 1.15 * Math.min(...out);
  });
}

/** The nearest place on a limb's axis: distance, metres along it, radius and direction there. */
function nearest({ core: { axis, radii } }: Limb, [x, y, z]: Vec) {
  let least = Infinity, on = 0, share = 0, at = 0, passed = 0;
  for (let i = 0; i + 1 < axis.length; i += 1) {
    const a = axis[i]!, b = axis[i + 1]!, dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], px = x - a[0], py = y - a[1], pz = z - a[2];
    const long = dx * dx + dy * dy + dz * dz, length = Math.sqrt(long), t = Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / (long || 1)));
    const off = (px - t * dx) ** 2 + (py - t * dy) ** 2 + (pz - t * dz) ** 2;
    if (off < least) [least, on, share, at] = [off, i, t, passed + t * length];
    passed += length;
  }
  return { distance: Math.sqrt(least), at, radius: radii[on]! + (radii[on + 1]! - radii[on]!) * share, direction: unit(sub(axis[on + 1]!, axis[on]!)) };
}
function core(axis: Vec[], radii: number[]): Core {
  const middle = axis.reduce((sum, at) => add(sum, at, 1 / axis.length), [0, 0, 0] as Vec);
  return { axis, radii, middle, reach: Math.max(...axis.map((at) => size(sub(at, middle)))), thickest: Math.max(...radii) };
}
/** The limb a point is deepest in: below a `share` of 1 it is inside. */
function inside(limbs: Limb[], point: Vec) {
  let best: (ReturnType<typeof nearest> & { limb: Limb; share: number }) | undefined;
  for (const limb of limbs) {
    if (best && (size(sub(point, limb.core.middle)) - limb.core.reach) / limb.core.thickest > best.share) continue;
    const to = nearest(limb, point), share = to.distance / to.radius;
    if (!best || share < best.share) best = { ...to, limb, share };
  }
  return best!;
}

/** An axis without its slices' jitter: every point is the mean of up to five around it. */
const even = (axis: Vec[]) => axis.map((_, i) => {
  const reach = Math.min(2, i, axis.length - 1 - i), around = axis.slice(i - reach, i + reach + 1);
  return around.reduce((sum, at) => add(sum, at, 1 / around.length), [0, 0, 0] as Vec);
});
const metres = (axis: Vec[]) => axis.slice(1).reduce((sum, at, i) => sum + size(sub(at, axis[i]!)), 0);

/** Where a limb's line, drawn back from its first metres outside, comes nearest its parent's axis. */
function rooted(limb: Limb, parent: Limb) {
  const from = limb.axis[0]!, back = unit(sub(from, along(limb, Math.min(1, BASE / limb.length)).at));
  let best = nearest(parent, from), hidden = 0;
  for (let metres = 0; metres < 3 * best.radius; metres += 0.005) { const to = nearest(parent, add(from, back, metres)); if (to.distance < best.distance) [best, hidden] = [to, metres]; }
  const reach = 0.25 / parent.length, share = Math.min(1, best.at / parent.length);
  return { reach: hidden + limb.length, at: best.at, height: along(parent, share).at[1], parentRadius: best.radius, parentDirection: heading(parent, Math.max(0, share - reach), Math.min(1, share + reach)) };
}

/** `step`: metres between slices. A side limb shorter than `least` metres is a bump, not a branch. */
export function skeleton(mesh: TreeMesh, step: number, least: number): Skeleton {
  const { points, faces } = mesh, near = points.map(() => new Map<number, number>()), parts = sets(points.length), edges = new Map<string, number>();
  for (const face of faces) face.forEach((a, k) => {
    const b = face[(k + 1) % 3]!, length = size(sub(points[a]!, points[b]!));
    near[a]!.set(b, length); near[b]!.set(a, length); parts.join(a, b);
    edges.set(`${a},${b}`, (edges.get(`${a},${b}`) ?? 0) + 1);
  });
  const openEdges = [...edges].filter(([key, count]) => count !== 1 || edges.get(key.split(",").reverse().join()) !== 1).length;
  const members = new Map<number, number[]>(), own = new Map<number, TreeMesh["faces"]>();
  for (let v = 0; v < points.length; v += 1) if (near[v]!.size) members.set(parts.find(v), [...(members.get(parts.find(v)) ?? []), v]);
  for (const face of faces) { const id = parts.find(face[0]); own.set(id, own.get(id) ?? []); own.get(id)!.push(face); }
  const ground = Math.min(...points.map((p) => p[1])), limbs: Limb[] = [], solids: Limb[] = [], fresh: Limb[] = [], gone = new Set<Limb>(), rings: number[][] = [];
  const ringsFrom = (foot: number[]) => {
    const seen = new Set(foot), radii: number[] = [];
    for (let ring = foot; ring.length; ring = [...new Set(ring.flatMap((v) => [...near[v]!.keys()]))].filter((v) => !seen.has(v) && seen.add(v))) {
      const middle = ring.reduce((sum, v) => add(sum, points[v]!, 1 / ring.length), [0, 0, 0] as Vec);
      radii.push(ring.reduce((sum, v) => sum + size(sub(points[v]!, middle)), 0) / ring.length);
    }
    return radii;
  };

  /** Slices a part from `foot` on, which lies in `from`. */
  function place(id: number, foot: number[], base?: ReturnType<typeof inside>, middle?: Vec) {
    rings.push(ringsFrom(foot));
    // A limb that never left its parent, such as a fork that runs along inside its limb, has no axis to stand on: what
    // starts in it stands on that parent.
    while (base && middle && !base.limb.axis.length && base.limb.parent) { const to = nearest(base.limb.parent, middle); base = { ...to, limb: base.limb.parent, share: to.distance / to.radius }; }
    const loops = slice(mesh, own.get(id)!, walk(points, near, foot.map((v) => [v, 0])), step);
    const first = loops.filter((loop) => !loop.below).sort((a, b) => b.weight - a.weight)[0];
    if (!first) return;
    /** How thick a limb is over its first slices. */
    const girth = (loop: Loop) => {
      let sum = 0, count = 0;
      for (let at: Loop | undefined = loop; at && count < 4; at = [...at.above].sort((a, b) => b.weight - a.weight)[0]) if (!at.open) { sum += at.radius; count += 1; }
      return count && sum / count;
    };
    const follow = (start: Loop, from: { limb: Limb; at: number; radius: number; direction: Vec } | undefined, base?: Vec) => {
      const limb: Limb = { level: from ? from.limb.level + 1 : 0, parent: from?.limb, axis: [], radii: [], length: 0, reach: 0, at: from?.at ?? 0, height: 0, parentRadius: from?.radius ?? 0, parentDirection: from?.direction ?? [0, 1, 0], core: core([[0, 0, 0]], [0]) };
      const sides: Loop[] = [];
      const buried: Pick<Loop, "centre" | "radius">[] = base ? [{ centre: base, radius: start.radius }] : [], path: Loop[] = [];
      let outside = !from, last = start;
      for (let at: Loop | undefined = start; at;) {
        if (!outside) { const to = nearest(from!.limb, at.centre); outside = to.distance > to.radius; }
        if (!at.open) (outside ? path : buried).push(at);
        const ahead: Loop[] = at.above.filter((next) => next.far - next.level * step > least).sort((a, b) => girth(b) - girth(a));
        const next: Loop | undefined = ahead[0] ?? [...at.above].sort((a, b) => b.far - a.far)[0];
        // Before a fork a slice holds both limbs. Those slices are neither limb's axis.
        if (ahead.length > 1) {
          while (path.length > 1 && path.at(-1)!.weight > ahead[0]!.weight * 1.05 && (at.level - path.at(-1)!.level) * step < 0.5) path.pop();
          sides.push(...ahead.slice(1));
        }
        last = at; at = next;
      }
      if (path.length < 2) {
        // It never leaves its parent, but another part may start in it.
        if (buried.length) { limb.level -= 1; limb.core = core(buried.map(({ centre }) => centre), buried.map(({ radius }) => radius)); solids.push(limb); fresh.push(limb); }
        return;
      }
      limb.axis = path.map(({ centre }) => centre); limb.radii = path.map(({ radius }) => radius);
      // The slices stop short of the tip by what is left of the walk.
      limb.axis.push(add(limb.axis.at(-1)!, unit(sub(limb.axis.at(-1)!, limb.axis.at(-2)!)), Math.max(0, last.far - path.at(-1)!.level * step)));
      limb.radii.push(limb.radii.at(-1)!);
      const raw = limb.axis;
      limb.axis = even(raw);
      limb.length = metres(limb.axis);
      limb.core = core([...buried.map(({ centre }) => centre), ...raw], [...buried.map(({ radius }) => radius), ...limb.radii]);
      // What a limb has left past its last twig may be too short to count. The twig then goes on as the limb, as it
      // does in a merged surface.
      const on = from && metres(from.limb.core.axis) - from.at < least && !gone.has(from.limb) ? from.limb : undefined;
      limb.reach = limb.length;
      if (from) Object.assign(limb, rooted(limb, from.limb));
      if (from && limb.length < least) { limb.level -= 1; solids.push(limb); fresh.push(limb); return; }
      if (on) {
        const cut = <T>(items: T[], axis: Vec[]) => items.slice(0, Math.max(2, axis.length - Math.ceil(least / step)));
        [on.radii, on.axis] = [[...cut(on.radii, on.axis), ...limb.radii], [...cut(on.axis, on.axis), ...limb.axis]];
        on.reach += metres(on.axis) - on.length;
        on.length = metres(on.axis);
        on.core = core([...cut(on.core.axis, on.core.axis), ...raw], [...cut(on.core.radii, on.core.axis), ...limb.radii]);
        gone.add(on);
      } else { limbs.push(limb); solids.push(limb); }
      fresh.push(on ?? limb);
      for (const loop of sides) follow(loop, { limb: on ?? limb, ...nearest(on ?? limb, loop.centre) });
    };
    follow(first, base, middle);
  }

  const waiting = new Map<number, { foot: number[]; middle: Vec; in: ReturnType<typeof inside> | undefined }[]>();
  for (const id of members.keys()) {
    const foot = limbs.length ? [] : members.get(id)!.filter((v) => points[v]![1] < ground + 1e-3);
    if (foot.length > 2) place(id, foot);
    else waiting.set(id, flats(mesh, own.get(id)!).map((flat) => ({ foot: flat, middle: flat.reduce((sum, v) => add(sum, points[v]!, 1 / flat.length), [0, 0, 0] as Vec), in: undefined })));
  }
  if (!limbs.length) throw new Error("no part of the tree has its foot at the lowest point");
  // The other parts are tubes with two flat ends. Each is placed on the limb that the middle of an end is deepest in,
  // those nearest an axis first, so that a fork right at the trunk finds its branch.
  const rounded = step / 10; // slices cut the corners of an axis by this much, more than a twig's tip is thick
  while (fresh.length) {
    const added = fresh.splice(0);
    for (const end of [...waiting.values()].flat()) { const to = inside(added, end.middle); if (!end.in || to.share < end.in.share || added.includes(end.in.limb)) end.in = inside(solids, end.middle); }
    const ready = [...waiting].flatMap(([id, ends]) => { const best = ends.reduce((a, b) => (b.in!.share < a.in!.share ? b : a), ends[0]!); return best && (best.in!.share < 1 || best.in!.distance < rounded) ? [{ id, ...best }] : []; }).sort((a, b) => a.in!.share - b.in!.share);
    for (const [i, part] of ready.entries()) if (!i || part.in!.share < 0.1) { waiting.delete(part.id); place(part.id, part.foot, inside(solids, part.middle), part.middle); }
  }
  // Surface inside another limb or on the ground is not seen.
  const exposed = faces.flatMap((face) => {
    const [a, b, c] = face.map((v) => points[v]!) as [Vec, Vec, Vec], middle: Vec = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    return middle[1] < ground + 1e-3 || inside(solids, middle).share < 0.8 ? [] : [{ height: middle[1] - ground, area: size(cross(sub(b, a), sub(c, a))) / 2 }];
  });
  return { limbs, rings, floating: waiting.size, parts: members.size, openEdges, exposed };
}

const mean = (values: number[]) => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : 0);
const quantiles = (values: number[], count = 10) => { const s = [...values].sort((a, b) => a - b); return Array.from({ length: count }, (_, i) => s[Math.floor(((i + 0.5) / count) * s.length)] ?? 0); };
const degrees = (radians: number) => (radians * 180) / Math.PI;
/** The place `share` of the way along a limb, and the radius there. */
function along(limb: Limb, share: number) {
  let left = share * limb.length;
  for (let i = 0; i + 1 < limb.axis.length; i += 1) {
    const [a, b] = [limb.axis[i]!, limb.axis[i + 1]!], length = size(sub(b, a));
    if (left <= length || i + 2 === limb.axis.length) { const t = Math.min(1, left / (length || 1)); return { at: between(a, b, t), radius: limb.radii[i]! + (limb.radii[i + 1]! - limb.radii[i]!) * t }; }
    left -= length;
  }
  return { at: limb.axis[0]!, radius: limb.radii[0]! };
}
const heading = (limb: Limb, from: number, to: number) => unit(sub(along(limb, to).at, along(limb, from).at));
const SHARES = [0.05, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95];

/** What a tree is compared by, a curve each. Level 1 grows from the trunk, 2 from level 1; a fork's thinner limb counts as a branch. */
export function measureTree(mesh: TreeMesh, made: Skeleton): Record<string, number[]> {
  const of = (level: number) => made.limbs.filter((limb) => (level < 3 ? limb.level === level : limb.level >= 3)), [trunk, first, second, third] = [of(0)[0]!, of(1), of(2), of(3)];
  const heights = mesh.points.map((p) => p[1]), low = Math.min(...heights), high = Math.max(...heights), foot = trunk.axis[0]!;
  const bins = Array<number>(10).fill(0);
  for (const { height, area } of made.exposed) bins[Math.min(9, Math.floor((height / (high - low)) * 10))]! += area;
  const profile = (limbs: Limb[]) => SHARES.map((share) => mean(limbs.map((limb) => along(limb, share).radius / limb.parentRadius)));
  const angle = (limbs: Limb[]) => quantiles(limbs.map((limb) => degrees(Math.acos(Math.max(-1, Math.min(1, dot(heading(limb, 0, Math.min(1, BASE / limb.length)), limb.parentDirection)))))));
  const upright = [...first].sort((a, b) => a.at - b.at), compass = upright.map((limb) => { const h = heading(limb, 0, 0.5); return degrees(Math.atan2(-h[2], h[0])); });
  return {
    height: [high - low],
    crown: quantiles(made.limbs.flatMap((limb) => Array.from({ length: Math.ceil(limb.length / 0.05) }, (_, i) => along(limb, (i * 0.05) / limb.length).at)).map((p) => Math.hypot(p[0] - foot[0], p[2] - foot[2]))),
    "branches 1": [first.length], "branches 2": [second.length], "branches 3+": [third.length],
    "lengths 1": quantiles(first.map(({ reach }) => reach)), "lengths 2": quantiles(second.map(({ reach }) => reach)),
    "length in all": [made.limbs.reduce((sum, { reach }) => sum + reach, 0)],
    "trunk radius": SHARES.map((share) => along(trunk, share).radius), "branch radius 1": profile(first), "branch radius 2": profile(second),
    "angles 1": angle(first), "angles 2": angle(second),
    "rise 1": quantiles(first.map((limb) => degrees(Math.asin(heading(limb, 0.7, 1)[1]) - Math.asin(heading(limb, 0, 0.3)[1])))),
    "spacing 1": quantiles(upright.slice(1).map((limb, i) => limb.height - upright[i]!.height)),
    "turns 1": quantiles(compass.slice(1).map((a, i) => Math.abs(((a - compass[i]! + 540) % 360) - 180))),
    "area by height": bins,
    "triangles per metre": [mesh.faces.length / made.limbs.reduce((sum, { reach }) => sum + reach, 0)],
  };
}

/** A limb as it was grown: the middle and the radius of each of its rings, from its start to its tip. */
export type Rings = { points: Vec[]; radii: number[] };

/**
 * The limbs of a tree of plain tubes, one for each part of the mesh: its rings of vertices, counted in edges from a
 * flat end. A tube's first ring lies inside its parent, on that limb's axis, so a limb is longer here by that hidden
 * start than from the bark on.
 */
export function tubes(mesh: TreeMesh): Rings[] {
  const { points, faces } = mesh, near = points.map(() => new Set<number>()), parts = sets(points.length), own = new Map<number, TreeMesh["faces"]>();
  for (const face of faces) face.forEach((a, k) => { const b = face[(k + 1) % 3]!; near[a]!.add(b); near[b]!.add(a); parts.join(a, b); });
  for (const face of faces) { const id = parts.find(face[0]); own.set(id, own.get(id) ?? []); own.get(id)!.push(face); }
  return [...own.values()].flatMap((part) => {
    const foot = flats(mesh, part)[0];
    if (!foot) return [];
    const seen = new Set(foot), limb: Rings = { points: [], radii: [] };
    for (let ring = foot; ring.length; ring = [...new Set(ring.flatMap((v) => [...near[v]!]))].filter((v) => !seen.has(v) && seen.add(v))) {
      const middle = ring.reduce((sum, v) => add(sum, points[v]!, 1 / ring.length), [0, 0, 0] as Vec);
      limb.points.push(middle);
      limb.radii.push(ring.reduce((sum, v) => sum + size(sub(points[v]!, middle)), 0) / ring.length);
    }
    return [limb];
  });
}

/**
 * What a tree's wood comes to, limb by limb: how many limbs of `least` metres or more it has, how many metres of limb,
 * and how many of those are thinner than `thin`. Between two rings a limb narrows evenly.
 */
export function measureLimbs(limbs: Rings[], thin: number, least: number): Record<string, number[]> {
  let count = 0, metres = 0, fine = 0;
  for (const { points, radii } of limbs) {
    let long = 0;
    for (let i = 0; i + 1 < points.length; i += 1) {
      const step = size(sub(points[i + 1]!, points[i]!)), [a, b] = [radii[i]!, radii[i + 1]!];
      long += step;
      // The share of the step on which the radius is below `thin`.
      fine += step * (a < thin && b < thin ? 1 : a >= thin && b >= thin ? 0 : (thin - Math.min(a, b)) / Math.abs(a - b));
    }
    metres += long;
    if (long >= least) count += 1;
  }
  return { limbs: [count], "metres of limb": [metres], "metres of thin limb": [fine] };
}
