// What the UVs of a tree's bark are like, read from its GLB alone: the same way for the Tree group and for Modular Tree.
import { readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";

type Vec = [number, number, number];
export type Uv = [number, number];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const size = (a: number[]) => Math.hypot(...a);

export type Bark = {
  /** glTF vertices of the bark, and how many of them have no UV or one that is not a number. */
  vertices: number; withoutUv: number;
  /** Per triangle that has area in space and in the texture: its square metres, and how many times as far one unit of V reaches along it as one unit of U. 1 is a texture that is not stretched. */
  texels: { area: number; stretch: number }[];
  /**
   * `mirrored`: the texture reads backwards from outside, on most of the bark. `flipped`: triangles that lie the other
   * way round in the texture than most. `folded`: triangles that have area in space but none in the texture.
   */
  mirrored: boolean; flipped: number; folded: number;
  /**
   * Seams: edges whose two triangles disagree about a corner's UV by more than a whole number of U, which a texture
   * that repeats does not show. `feet` are closed rings of them with bark on both sides, `ends` closed rings round a
   * flat end of a tube, `loose` whatever is no closed ring. `metres` is their length in all.
   */
  seams: { feet: number; ends: number; loose: number; metres: number };
  /** Edges where U jumps by a whole number, and their length: the line along a limb where a texture's sides meet. */
  wraps: { edges: number; metres: number };
};

/**
 * The bark of the GLB's mesh: every primitive whose material is called `material`. `warp` changes a corner's UV before
 * anything is measured, to show that wrong UVs are seen: it gets the UV and where the corner is, y up.
 */
export async function readBark(glb: string, material = "Bark", warp: (uv: Uv, point: Vec) => Uv = (uv) => uv): Promise<Bark> {
  const document = await new NodeIO().readBinary(new Uint8Array(await readFile(glb)));
  const ids = new Map<string, number>(), points: Vec[] = [], uvs: Uv[] = [], place: number[] = [], triangles: [number, number, number][] = [];
  let withoutUv = 0;
  for (const primitive of document.getRoot().listMeshes().flatMap((made) => made.listPrimitives())) {
    if (primitive.getMaterial()?.getName() !== material) continue;
    const position = primitive.getAttribute("POSITION")!, uv = primitive.getAttribute("TEXCOORD_0"), index = primitive.getIndices()!.getArray()!, first = uvs.length;
    for (let i = 0; i < position.getCount(); i += 1) {
      const point = position.getElement(i, []) as Vec, key = point.join(), [u, v] = (uv?.getElement(i, []) ?? [NaN, NaN]) as Uv;
      if (!Number.isFinite(u) || !Number.isFinite(v)) withoutUv += 1;
      // glTF counts V from the top of the picture. Blender, and the mesher this is compared with, from the bottom.
      uvs.push(warp([u, 1 - v], point));
      place.push(ids.get(key) ?? (ids.set(key, points.length), points.push(point) - 1));
    }
    for (let i = 0; i < index.length; i += 3) triangles.push([first + index[i]!, first + index[i + 1]!, first + index[i + 2]!]);
  }
  return barkOf({ points, uvs, place, triangles, withoutUv });
}

/** A tree as test/blender/oracles/tree_bark_oracle.py writes it: points, faces of four of them, and each face corner's UV. */
export type OracleBark = { points: Vec[]; faces: number[][]; uvs: Uv[][] };

/**
 * The bark of a tree Modular Tree meshed, with the UVs it gave it. A face of four is two triangles from its first
 * corner, as the MTree source's faces are in its GLB.
 */
export function oracleBark({ points, faces, uvs: corners }: OracleBark): Bark {
  const uvs: Uv[] = [], place: number[] = [], triangles: [number, number, number][] = [];
  for (const [index, face] of faces.entries()) {
    const first = uvs.length;
    face.forEach((point, corner) => { uvs.push(corners[index]![corner]!); place.push(point); });
    for (let corner = 1; corner < face.length - 1; corner += 1) triangles.push([first, first + corner, first + corner + 1]);
  }
  return barkOf({ points, uvs, place, triangles, withoutUv: uvs.filter(([u, v]) => !Number.isFinite(u) || !Number.isFinite(v)).length });
}

/** `uvs` and `place` are per corner: its UV and which of `points` it is at. `triangles` name three corners each. */
function barkOf({ points, uvs, place, triangles, withoutUv }: { points: Vec[]; uvs: Uv[]; place: number[]; triangles: [number, number, number][]; withoutUv: number }): Bark {
  const texels: Bark["texels"] = [], edges = new Map<string, { a: number; b: number }[]>();
  let forwards = 0, backwards = 0, folded = 0;
  for (const corners of triangles) {
    const [a, b, c] = corners.map((corner) => points[place[corner]!]!) as [Vec, Vec, Vec], [ta, tb, tc] = corners.map((corner) => uvs[corner]!) as [Uv, Uv, Uv];
    if (new Set(corners.map((corner) => place[corner])).size < 3) continue;
    const e1 = sub(b, a), e2 = sub(c, a), area = size(cross(e1, e2)) / 2, d1 = [tb[0] - ta[0], tb[1] - ta[1]], d2 = [tc[0] - ta[0], tc[1] - ta[1]], turn = d1[0]! * d2[1]! - d1[1]! * d2[0]!;
    corners.forEach((corner, k) => {
      const next = corners[(k + 1) % 3]!, [low, high] = place[corner]! < place[next]! ? [corner, next] : [next, corner], key = `${place[low]},${place[high]}`;
      edges.set(key, [...(edges.get(key) ?? []), { a: low, b: high }]);
    });
    if (area < 1e-12) continue;
    // Next to the triangle's own size in the texture, so that a thin twig's small triangles are judged like a trunk's.
    const least = 1e-6 * (size(d1) * size(d2));
    if (Math.abs(turn) <= least) { folded += 1; continue; }
    if (turn > 0) forwards += 1; else backwards += 1;
    // How far a step of one in U and one in V reaches in space.
    const along = e1.map((v, i) => (v * d2[1]! - e2[i]! * d1[1]!) / turn), up = e1.map((v, i) => (e2[i]! * d1[0]! - v * d2[0]!) / turn);
    texels.push({ area, stretch: size(up) / size(along) });
  }
  const mirrored = backwards > forwards, flipped = Math.min(forwards, backwards);
  const close = (a: number, b: number) => Math.abs(a - b) < 2e-4 * Math.max(1, Math.abs(a), Math.abs(b));
  const seam: [number, number][] = [], wraps = { edges: 0, metres: 0 };
  let metres = 0;
  for (const sides of edges.values()) {
    if (sides.length !== 2) continue;
    const [one, other] = sides as [{ a: number; b: number }, { a: number; b: number }], length = size(sub(points[place[one.a]!]!, points[place[one.b]!]!));
    const jump = Math.round(uvs[one.a]![0] - uvs[other.a]![0]);
    const whole = [[one.a, other.a], [one.b, other.b]].every(([x, y]) => close(uvs[x!]![0] - jump, uvs[y!]![0]) && close(uvs[x!]![1], uvs[y!]![1]));
    if (!whole) { seam.push([place[one.a]!, place[one.b]!]); metres += length; } else if (jump !== 0) { wraps.edges += 1; wraps.metres += length; }
  }
  // The seams' edges in pieces that hang together. A piece is a closed ring when two of its edges meet at each point.
  const parent = new Map<number, number>(), find = (i: number): number => { let at = i; while (parent.get(at) !== at) at = parent.get(at)!; parent.set(i, at); return at; };
  const degree = new Map<number, number>();
  for (const [a, b] of seam) {
    for (const v of [a, b]) { if (!parent.has(v)) parent.set(v, v); degree.set(v, (degree.get(v) ?? 0) + 1); }
    parent.set(find(a), find(b));
  }
  const pieces = new Map<number, { ring: boolean; end: boolean }>();
  for (const v of parent.keys()) { const piece = pieces.get(find(v)) ?? { ring: true, end: false }; piece.ring &&= degree.get(v) === 2; pieces.set(find(v), piece); }
  // A flat end has a triangle with all three corners on its ring. Bark that goes on has its next ring's points there.
  for (const corners of triangles) {
    const [a, b, c] = corners.map((corner) => place[corner]!) as [number, number, number];
    if (parent.has(a) && parent.has(b) && parent.has(c) && find(a) === find(b) && find(b) === find(c)) pieces.get(find(a))!.end = true;
  }
  const all = [...pieces.values()], rings = all.filter(({ ring }) => ring);
  return { vertices: uvs.length, withoutUv, texels, mirrored, flipped, folded, seams: { feet: rings.filter(({ end }) => !end).length, ends: rings.filter(({ end }) => end).length, loose: all.length - rings.length, metres }, wraps };
}

/** The share of the bark's area whose texture is stretched by more than `times` one way or the other, and the stretch that half the area is within. */
export function stretched({ texels }: Bark, times: number) {
  const all = texels.reduce((sum, { area }) => sum + area, 0), off = texels.map(({ area, stretch }) => ({ area, by: Math.exp(Math.abs(Math.log(stretch))) })).sort((a, b) => a.by - b.by);
  let seen = 0;
  const median = off.find(({ area }) => (seen += area) >= all / 2)?.by ?? NaN;
  return { share: off.filter(({ by }) => by > times).reduce((sum, { area }) => sum + area, 0) / all, median };
}
