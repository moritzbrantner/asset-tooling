// Levels of detail for a plant's loose leaves and its thin stems, and how they are judged
// (docs/geometry-nodes.md#leaves-and-twigs). scripts/studio-lods.ts picks them by the `leaves` and `twigs` profiles.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { NodeIO, type Accessor, type Document, type Primitive } from "@gltf-transform/core";
import { compactPrimitive, mergeDocuments, prune, unpartition } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { blenderScriptSpec, type BlenderSpecInput } from "../src/blender-script-spec.js";
import { canonicalJson } from "../src/canonical.js";
import { sha256Bytes } from "../src/hash.js";
import { LOD_SILHOUETTE, silhouettePixels, withSilhouettes, type LodChain } from "../src/kit-lod-policy.js";

// The generation backend is untyped.
const { generateAsset }: {
  generateAsset(spec: string): Promise<{ receipt: { observations: { script: { levels: { iou: number; pixels: number }[] } } } }>;
} = await import(new URL("../src/core.js", import.meta.url).href);

type Point = [number, number, number];
const point = (positions: Accessor, vertex: number) => positions.getElement(vertex, [0, 0, 0]) as Point;
const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const apart = (a: Point, b: Point) => Math.hypot(...minus(a, b));
/** `a`, moved away from `from` by `scale` and set down round `to`. */
const scaled = (a: Point, from: Point, to: Point, scale: number) => a.map((value, axis) => to[axis]! + scale * (value - from[axis]!)) as Point;
const primitivesOf = (document: Document) => document.getRoot().listMeshes().flatMap(mesh => mesh.listPrimitives());

/** The area of some triangles, and the middle of it. */
function surface(positions: Accessor, corners: readonly number[]) {
  const middle: Point = [0, 0, 0];
  let area = 0;
  for (let i = 0; i < corners.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map(k => point(positions, corners[i + k]!)) as [Point, Point, Point], u = minus(b, a), v = minus(c, a);
    const share = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    area += share;
    for (const axis of [0, 1, 2] as const) middle[axis] += share * (a[axis] + b[axis] + c[axis]) / 3;
  }
  return { area, middle: middle.map(value => value / (area || 1)) as Point };
}

/**
 * The loose pieces of a primitive, each as the vertices of its triangles, with the place of every vertex. A GLB splits
 * a corner wherever its normal or UV differs, so triangles hang together by place and not by vertex.
 */
export function loosePieces(primitive: Primitive) {
  const positions = primitive.getAttribute("POSITION")!, indices = primitive.getIndices()!.getArray()!;
  const named = new Map<string, number>(), places = new Map<number, number>(), parents: number[] = [];
  for (const vertex of indices) {
    if (places.has(vertex)) continue;
    const key = point(positions, vertex).join(",");
    if (!named.has(key)) named.set(key, parents.push(parents.length) - 1);
    places.set(vertex, named.get(key)!);
  }
  const root = (place: number) => {
    while (parents[place] !== place) place = parents[place] = parents[parents[place]!]!;
    return place;
  };
  for (let i = 0; i < indices.length; i += 3) {
    for (const k of [1, 2]) parents[root(places.get(indices[i + k]!)!)] = root(places.get(indices[i]!)!);
  }
  const pieces = new Map<number, number[]>();
  for (let i = 0; i < indices.length; i += 3) {
    const piece = root(places.get(indices[i]!)!);
    if (!pieces.has(piece)) pieces.set(piece, []);
    pieces.get(piece)!.push(indices[i]!, indices[i + 1]!, indices[i + 2]!);
  }
  return { pieces: [...pieces.values()], places };
}

type Leaf = { corners: number[]; middle: Point; whole: number };

/** Leaves in `count` groups of neighbours, as even in number as can be: parted across their longest side again and again. */
function neighbours(leaves: Leaf[], count: number): Leaf[][] {
  if (count <= 1) return [leaves];
  const reach = [0, 1, 2].map(axis => {
    const along = leaves.map(leaf => leaf.middle[axis]!);
    return along.reduce((a, b) => Math.max(a, b)) - along.reduce((a, b) => Math.min(a, b));
  });
  const axis = reach.indexOf(Math.max(...reach)), half = count >> 1, cut = Math.round(leaves.length * half / count);
  const sorted = [...leaves].sort((a, b) => a.middle[axis]! - b.middle[axis]!);
  return [...neighbours(sorted.slice(0, cut), half), ...neighbours(sorted.slice(cut), count - half)];
}

/** What a material needs of the surface to be worth its triangles at a distance: a leaf's stalk has a tenth of its leaf's. */
const SLIGHT = .2;

/**
 * Loose leaves (cards, or leaf meshes that hang on nothing) in at most `budget` triangles. Collapsing edges would take
 * them away one by one and leave the crown bare. Here every leaf first gets simpler, down to one triangle, and only then
 * do leaves go: each that stays stands for a group of neighbours. It is enlarged round its middle until it has the area
 * they all had, the rule of stochastic simplification (Cook, Halstead, Planck and Ryu 2007,
 * https://doi.org/10.1145/1276377.1276477) that nature_lod.py's `thin` and MTree's canopy follow too. Leaves are seen
 * from both sides, which `twoSided` tells the materials. Materials with little of the surface, such as stalks, go first.
 */
export async function thinLeaves(document: Document, budget: number) {
  await MeshoptSimplifier.ready;
  const sheets = primitivesOf(document).map(primitive => {
    const positions = primitive.getAttribute("POSITION")!;
    const leaves = loosePieces(primitive).pieces.map(corners => ({ corners, ...surface(positions, corners) }));
    return { primitive, positions, leaves, area: leaves.reduce((sum, leaf) => sum + leaf.area, 0), triangles: primitive.getIndices()!.getCount() / 3 };
  });
  const most = Math.max(...sheets.map(sheet => sheet.area)), kept = sheets.filter(sheet => sheet.area >= SLIGHT * most);
  const triangles = kept.reduce((sum, sheet) => sum + sheet.triangles, 0);
  for (const { primitive, positions, leaves, triangles: own } of sheets) {
    const share = Math.floor(budget * own / triangles), each = Math.max(1, Math.floor(share / leaves.length));
    if (!kept.some(sheet => sheet.primitive === primitive) || share < 1) {
      primitive.dispose();
      continue;
    }
    const simple = leaves.map(({ corners, middle, area }): Leaf => {
      if (corners.length <= 3 * each) return { corners, middle, whole: area };
      const vertices = [...new Set(corners)], order = new Map(vertices.map((vertex, index) => [vertex, index]));
      const [cut] = MeshoptSimplifier.simplify(new Uint32Array(corners.map(vertex => order.get(vertex)!)),
        new Float32Array(vertices.flatMap(vertex => point(positions, vertex))), 3, 3 * each, 1, ["Permissive"]);
      // A leaf that cannot be made that simple keeps its largest triangles.
      const faces = Array.from({ length: cut.length / 3 }, (_, i) => [0, 1, 2].map(k => vertices[cut[3 * i + k]!]!))
        .sort((a, b) => surface(positions, b).area - surface(positions, a).area).slice(0, each);
      return { corners: faces.length ? faces.flat() : corners.slice(0, 3 * each), middle, whole: area };
    });
    const indices: number[] = [];
    for (const group of neighbours(simple, Math.min(simple.length, Math.floor(share / each)))) {
      const whole = group.reduce((sum, leaf) => sum + leaf.whole, 0);
      const middle = [0, 1, 2].map(axis => group.reduce((sum, leaf) => sum + leaf.whole * leaf.middle[axis]!, 0) / (whole || 1)) as Point;
      const leaf = group.reduce((best, next) => apart(next.middle, middle) < apart(best.middle, middle) ? next : best);
      const now = surface(positions, leaf.corners);
      if (!now.area) continue;
      for (const vertex of new Set(leaf.corners)) {
        positions.setElement(vertex, scaled(point(positions, vertex), now.middle, leaf.middle, Math.sqrt(whole / now.area)));
      }
      indices.push(...leaf.corners);
    }
    primitive.getIndices()!.setArray(new Uint32Array(indices));
    compactPrimitive(primitive);
  }
  // A leaf or a stem may get its texture later, from the game: its UVs stay though no material reads them yet.
  await document.transform(prune({ keepAttributes: true }));
}

/** Leaves are seen from both sides. A Geometry Nodes GLB does not say so, and a game would cull half of a crown. */
export function twoSided(document: Document) {
  for (const material of document.getRoot().listMaterials()) material.setDoubleSided(true);
}

/** A tube: the vertices round each of its rings. `next` is a place's vertex in the face towards the next place, `last` in the face before. */
type Ring = { next: number[]; last: number[]; middle: Point };
type Tube = { rings: Ring[]; outwards: boolean; area: number; length: number };

/** The rings of an open tube, from one end to the other, or nothing if the piece is something else. */
function tubeOf(positions: Accessor, corners: number[], places: Map<number, number>): Tube | undefined {
  // An edge of one triangle only is on an end of the tube.
  const edges = new Map<string, number>(), beside = new Map<number, Set<number>>(), at = new Map<number, Point>();
  for (let i = 0; i < corners.length; i += 3) {
    const face = [0, 1, 2].map(k => places.get(corners[i + k]!)!);
    face.forEach((a, k) => {
      const b = face[(k + 1) % 3]!, key = Math.min(a, b) + "/" + Math.max(a, b);
      edges.set(key, (edges.get(key) ?? 0) + 1);
      for (const [from, to] of [[a, b], [b, a]] as const) {
        if (!beside.has(from)) beside.set(from, new Set());
        beside.get(from)!.add(to);
      }
      at.set(a, point(positions, corners[i + k]!));
    });
  }
  const rim = new Map<number, number[]>();
  for (const [key, count] of edges) {
    if (count !== 1) continue;
    const [a, b] = key.split("/").map(Number) as [number, number];
    rim.set(a, [...rim.get(a) ?? [], b]);
    rim.set(b, [...rim.get(b) ?? [], a]);
  }
  if (!rim.size || [...rim.values()].some(ends => ends.length !== 2)) return;
  /** Some places in their order round a ring. */
  const round = (ring: Set<number>, links: (place: number) => Iterable<number>) => {
    const start = Math.min(...ring), order = [start];
    for (let place = start; ;) {
      const next = [...links(place)].filter(other => ring.has(other) && !order.includes(other)).sort((a, b) => a - b)[0];
      if (next === undefined) break;
      order.push(place = next);
    }
    return order.length === ring.size && [...links(order.at(-1)!)].includes(start) ? order : undefined;
  };
  const end = new Set<number>();
  for (const queue = [Math.min(...rim.keys())]; queue.length;) {
    const place = queue.pop()!;
    if (end.has(place)) continue;
    end.add(place);
    queue.push(...rim.get(place)!);
  }
  const first = round(end, place => rim.get(place)!), sides = first?.length ?? 0;
  if (!first || sides < 3 || rim.size !== 2 * sides || beside.size % sides) return;
  const orders = [first], seen = new Set(first);
  while (seen.size < beside.size) {
    const before = orders.at(-1)!, ring = new Set(before.flatMap(place => [...beside.get(place)!].filter(other => !seen.has(other))));
    let order = ring.size === sides ? round(ring, place => beside.get(place)!) : undefined;
    if (!order) return;
    // Start and turn the ring as the one before it, so that a side runs straight along the tube.
    const starts = [order, [...order].reverse()].flatMap(way => way.map((_, from) => [...way.slice(from), ...way.slice(0, from)]));
    const off = (way: number[]) => way.reduce((sum, place, side) => sum + apart(at.get(place)!, at.get(before[side]!)!), 0);
    order = starts.reduce((best, way) => off(way) < off(best) ? way : best);
    orders.push(order);
    for (const place of order) seen.add(place);
  }
  const spot = new Map(orders.flatMap((order, ring) => order.map((place, side) => [place, [ring, side] as const] as const)));
  const rings = orders.map((order): Ring => ({ next: [], last: [], middle: [0, 1, 2].map(axis => order.reduce((sum, place) => sum + at.get(place)![axis]!, 0) / sides) as Point }));
  let outwards: boolean | undefined;
  for (let i = 0; i < corners.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const [a, b, c] = [0, 1, 2].map(step => corners[i + (k + step) % 3]!) as [number, number, number];
      const [ring, side] = spot.get(places.get(a)!)!, [other, to] = spot.get(places.get(b)!)!;
      if (ring !== other) continue;
      const forward = (side + 1) % sides === to;
      if (!forward && (to + 1) % sides !== side) continue;
      const [from, onto] = forward ? [a, b] : [b, a];
      rings[ring]!.next[forward ? side : to] = from;
      rings[ring]!.last[forward ? to : side] = onto;
      outwards ??= forward === spot.get(places.get(c)!)![0] > ring;
    }
  }
  if (outwards === undefined || rings.some(ring => [ring.next, ring.last].some(way => way.length !== sides || way.includes(undefined as never)))) return;
  return { rings, outwards, area: surface(positions, corners).area, length: rings.slice(1).reduce((sum, ring, i) => sum + apart(ring.middle, rings[i]!.middle), 0) };
}

/** Where to put the rings that a line keeps (their numbers), so that the straight pieces between them run through the middle of what the line was: least squares. */
function fitted(line: Point[], kept: number[]): Point[] {
  const places = kept.map(index => line[index]!);
  if (kept.length === line.length) return places;
  const along = [0];
  for (let i = 1; i < line.length; i++) along.push(along[i - 1]! + apart(line[i]!, line[i - 1]!));
  let piece = 0;
  const samples = line.map((place, i) => {
    if (piece < kept.length - 2 && i > kept[piece + 1]!) piece++;
    const low = along[kept[piece]!]!, high = along[kept[piece + 1]!]!;
    return { place, piece, share: (along[i]! - low) / (high - low || 1), weight: along[Math.min(i + 1, line.length - 1)]! - along[Math.max(0, i - 1)]! };
  });
  // One ring after the other, the others held: 30 rounds settle a stem to well under a millimetre.
  for (let round = 0; round < 30; round++) places.forEach((_, ring) => {
    const sum: Point = [0, 0, 0];
    let whole = 0;
    for (const { place, piece, share, weight } of samples) {
      const own = piece === ring ? 1 - share : piece === ring - 1 ? share : 0;
      if (!own) continue;
      const other = places[piece === ring ? ring + 1 : ring - 1]!;
      for (const axis of [0, 1, 2] as const) sum[axis] += weight * own * (place[axis] - (1 - own) * other[axis]);
      whole += weight * own * own;
    }
    if (whole) places[ring] = sum.map(value => value / whole) as Point;
  });
  return places;
}

/** How far a stem may be moved, as a share of the plant's size, before it counts as gone from where it was: half a pixel where the last level takes over. */
const MOVED = .02;

/**
 * Thin tubes in at most `budget` triangles, or false if the mesh has anything else in it. A collapse flattens a tube of
 * four sides, and a stem thinner than a pixel fades with its width. So here a tube keeps its width and becomes a trough
 * of two faces: three corners of a ring, one side left open. Seen from both sides that covers what the closed tube
 * covers, whichever way one looks. Then rings go, or whole stems, whichever takes least from where the stems are seen.
 * The rings that stay move to where the stem runs through the middle of its old curve, and what is left of the budget
 * closes the largest stems again. A ring with fewer corners is enlarged to the girth it had: that is how wide it looks, averaged round it.
 */
export async function thinTubes(document: Document, budget: number) {
  const parts = primitivesOf(document).map(primitive => {
    const positions = primitive.getAttribute("POSITION")!, { pieces, places } = loosePieces(primitive);
    return { primitive, positions, tubes: pieces.map(corners => tubeOf(positions, corners, places)) };
  });
  if (!parts.length || parts.some(part => part.tubes.includes(undefined))) return false;
  const all = parts.flatMap(part => part.tubes as Tube[]);
  const reach = Math.max(...[0, 1, 2].map(axis => {
    const along = all.flatMap(tube => tube.rings.map(ring => ring.middle[axis]!));
    return along.reduce((a, b) => Math.max(a, b)) - along.reduce((a, b) => Math.min(a, b));
  }));
  /** What a tube can best do without: a ring between two others, or (ring 0) itself, by the area that is then missed for every segment saved. */
  const cheapest = (tube: Tube) => {
    let least = { ring: 0, cost: tube.area / (tube.rings.length - 1) };
    for (let ring = 1; ring < tube.rings.length - 1; ring++) {
      const [a, b, c] = [ring - 1, ring, ring + 1].map(index => tube.rings[index]!.middle) as [Point, Point, Point], along = minus(c, a), to = minus(b, a);
      const dot = (u: Point, v: Point) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
      const share = Math.min(1, Math.max(0, dot(along, to) / (dot(along, along) || 1)));
      const cost = tube.area / tube.length * (apart(a, b) + apart(b, c)) * Math.min(1, apart(to, along.map(value => value * share) as Point) / (MOVED * reach));
      if (cost < least.cost) least = { ring, cost };
    }
    return least;
  };
  const lines = new Map(all.map(tube => [tube, tube.rings.map(ring => ring.middle)])), kept = new Map(all.map(tube => [tube, cheapest(tube)]));
  for (let left = all.reduce((sum, tube) => sum + tube.rings.length - 1, 0); 4 * left > budget && kept.size;) {
    const [tube, { ring }] = [...kept].reduce((best, next) => next[1].cost < best[1].cost ? next : best);
    left -= ring ? 1 : tube.rings.length - 1;
    if (!ring) {
      kept.delete(tube);
      continue;
    }
    tube.rings.splice(ring, 1);
    kept.set(tube, cheapest(tube));
  }
  const segments = (tube: Tube) => tube.rings.length - 1, closed = new Set<Tube>();
  let spare = budget - 4 * [...kept.keys()].reduce((sum, tube) => sum + segments(tube), 0);
  for (const tube of [...kept.keys()].sort((a, b) => b.area - a.area)) {
    if (2 * segments(tube) > spare) continue;
    closed.add(tube);
    spare -= 2 * segments(tube);
  }
  for (const { primitive, positions, tubes } of parts) {
    const indices: number[] = [];
    for (const tube of tubes as Tube[]) {
      if (!kept.has(tube)) continue;
      const sides = tube.rings[0]!.next.map((_, side) => side), corners = [0, 1, 2].map(k => Math.round(k * sides.length / 3)) as [number, number, number];
      const line = lines.get(tube)!, places = fitted(line, tube.rings.map(ring => line.indexOf(ring.middle)));
      for (const [index, ring] of tube.rings.entries()) {
        const girth = (round: number[]) => round.reduce((sum, side, k) => sum + apart(point(positions, ring.next[side]!), point(positions, ring.next[round[(k + 1) % round.length]!]!)), 0);
        const now = girth(corners), scale = now ? girth(sides) / now : 1;
        const from = corners.reduce((sum, side) => sum.map((value, axis) => value + point(positions, ring.next[side]!)[axis]! / 3) as Point, [0, 0, 0] as Point);
        for (const vertex of new Set(corners.flatMap(side => [ring.next[side]!, ring.last[side]!]))) {
          positions.setElement(vertex, scaled(point(positions, vertex), from, places[index]!, scale));
        }
      }
      tube.rings.slice(1).forEach((high, below) => {
        const low = tube.rings[below]!;
        for (const [side, to] of ([[corners[0], corners[1]], [corners[1], corners[2]], [corners[2], corners[0]]] as const).slice(0, closed.has(tube) ? 3 : 2)) {
          const face = [low.next[side]!, low.last[to]!, high.last[to]!, low.next[side]!, high.last[to]!, high.next[side]!];
          indices.push(...tube.outwards ? face : face.reverse());
        }
      });
    }
    if (!indices.length) {
      primitive.dispose();
      continue;
    }
    primitive.getIndices()!.setArray(new Uint32Array(indices));
    compactPrimitive(primitive);
  }
  twoSided(document);
  // A leaf or a stem may get its texture later, from the game: its UVs stay though no material reads them yet.
  await document.transform(prune({ keepAttributes: true }));
  return true;
}

/**
 * `chain` with each level's overlap with LOD0 at its switch, by the share of each pixel they cover
 * (adapters/blender/foliage_coverage.py): measureLodSilhouettes for what is thinner than a pixel there.
 */
export async function measureFoliageCoverage(chain: LodChain, glbs: Record<string, Uint8Array>, { workspace, assetId }: { workspace: string; assetId: string }) {
  const [recipe, silhouette] = await Promise.all(["foliage_coverage.py", "lod_silhouette.py"].map(name => readBlenderRecipeSource(name)));
  const files: Record<string, Uint8Array> = { "foliage_coverage.py": recipe!.bytes, "lod_silhouette.py": silhouette!.bytes };
  const inputs: { script: BlenderSpecInput } & Record<string, BlenderSpecInput> = {
    script: { path: "foliage_coverage.py", sha256: recipe!.sha256 }, silhouette: { path: "lod_silhouette.py", sha256: silhouette!.sha256 },
  };
  const name = (index: number) => index ? "level" + index : "lod0";
  chain.levels.forEach(({ variant }, index) => {
    files[name(index) + ".glb"] = glbs[variant]!;
    inputs[name(index)] = { path: name(index) + ".glb", sha256: sha256Bytes(glbs[variant]!) };
  });
  await mkdir(workspace, { recursive: true });
  for (const [file, bytes] of Object.entries(files)) await writeFile(join(workspace, file), bytes);
  const spec = join(workspace, "asset.json");
  await writeFile(spec, canonicalJson(blenderScriptSpec({
    assetId, inputs, blenderVersion: recipe!.blenderVersion, output: "coverage.json",
    arguments: { schemaVersion: 1, views: LOD_SILHOUETTE.views, samples: 64, levels: chain.levels.slice(1).map((_, at) => ({ input: name(at + 1), pixels: silhouettePixels(chain, at + 1) })) },
  })) + "\n");
  const { receipt } = await generateAsset(spec);
  return withSilhouettes(chain, receipt.observations.script.levels);
}

/** Several GLBs as one, for the measure only. */
export async function together(glbs: Uint8Array[]) {
  const io = new NodeIO(), [whole, ...others] = await Promise.all(glbs.map(glb => io.readBinary(glb)));
  for (const other of others) mergeDocuments(whole!, other);
  const [scene, ...rest] = whole!.getRoot().listScenes();
  for (const extra of rest) {
    for (const child of extra.listChildren()) scene!.addChild(child);
    extra.dispose();
  }
  await whole!.transform(unpartition());
  return io.writeBinary(whole!);
}
