// What Pack Atlas and Grade Stone made, read from GLBs alone (docs/geometry-nodes.md#mesh-operations): where each mesh's
// UVs went, whether every texel they reach is the mesh's own, and what colour a graded map has. Nothing here comes from
import { NodeIO, type Document, type Texture } from "@gltf-transform/core";
import { decodePng } from "../src/lod-bake.js";

export type Rect = { x: number; y: number; edge: number };
export type Pixels = { width: number; height: number; pixels: Uint8Array };
export const KINDS = ["colour", "normal", "rough"] as const;
export type Kind = (typeof KINDS)[number];
export type Baked = { document: Document; uv: number[]; position: number[]; normal: number[]; maps: Record<Kind, Pixels>; images: Record<Kind, Uint8Array> };

/** An attribute of every corner in triangle order, whatever order the vertices are in. */
export function corners(document: Document, semantic: string): number[] {
  return document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives()).flatMap((primitive) => {
    const attribute = primitive.getAttribute(semantic)!, element: number[] = [];
    return Array.from(primitive.getIndices()!.getArray()!).flatMap((index) => [...attribute.getElement(index, element)]);
  });
}

/** A baked GLB's corners and its maps, decoded. */
export async function readBaked(glb: Uint8Array): Promise<Baked> {
  const document = await new NodeIO().readBinary(glb), root = document.getRoot();
  const material = root.listMaterials()[0]!;
  const textures: Record<Kind, Texture> = { colour: material.getBaseColorTexture()!, normal: material.getNormalTexture()!, rough: material.getMetallicRoughnessTexture()! };
  const images = Object.fromEntries(KINDS.map((kind) => [kind, textures[kind].getImage()!])) as Record<Kind, Uint8Array>;
  return {
    document, uv: corners(document, "TEXCOORD_0"), position: corners(document, "POSITION"), normal: corners(document, "NORMAL"), images,
    maps: Object.fromEntries(KINDS.map((kind) => [kind, decodePng(images[kind])])) as Record<Kind, Pixels>,
  };
}

/** The rectangle the UVs moved by, in pixels of an atlas `size` wide: the straight line from old to new UVs, by least squares. */
export function movedBy(before: number[], after: number[], size: number): Rect {
  const fit = (axis: 0 | 1) => {
    let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = axis; i < before.length; i += 2) { const x = before[i]!, y = after[i]!; n += 1; sx += x; sy += y; sxx += x * x; sxy += x * y; }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    return { edge: slope * size, at: ((sy - slope * sx) / n) * size };
  };
  const u = fit(0), v = fit(1);
  return { x: u.at, y: v.at, edge: (u.edge + v.edge) / 2 };
}
export const rounded = ({ x, y, edge }: Rect): Rect => ({ x: Math.round(x) + 0, y: Math.round(y) + 0, edge: Math.round(edge) });

/** The furthest a corner's new UV lies from where `rect` puts its old one, in pixels of the atlas. */
export function uvError(before: number[], after: number[], rect: Rect, size: number) {
  return before.reduce((worst, value, i) => Math.max(worst, Math.abs(after[i]! * size - (i % 2 ? rect.y : rect.x) - value * rect.edge)), 0);
}

/** What is wrong with a layout: rectangles that overlap or leave the atlas, and UVs closer than `margin` pixels to
 * their rectangle's edge. Meshes on the very same rectangle share it, when `shares` says they may. */
export function layoutProblems(meshes: Record<string, { rect: Rect; uv: number[] }>, size: number, margin: number, shares: (a: string, b: string) => boolean = () => false): string[] {
  const problems: string[] = [], entries = Object.entries(meshes);
  for (const [index, [name, { rect, uv }]] of entries.entries()) {
    if (rect.x < 0 || rect.y < 0 || rect.x + rect.edge > size || rect.y + rect.edge > size) problems.push(`${name} leaves the atlas`);
    for (const [other, { rect: its }] of entries.slice(index + 1)) {
      if (rect.x < its.x + its.edge && its.x < rect.x + rect.edge && rect.y < its.y + its.edge && its.y < rect.y + rect.edge && !shares(name, other)) problems.push(`${name} overlaps ${other}`);
    }
    let clear = Infinity;
    for (let i = 0; i < uv.length; i += 2) for (const [at, start] of [[uv[i]! * size, rect.x], [uv[i + 1]! * size, rect.y]] as const) clear = Math.min(clear, at - start, start + rect.edge - at);
    if (clear < margin - 0.01) problems.push(`${name} comes within ${clear.toFixed(2)} pixels of its rectangle's edge`);
  }
  return problems;
}

const texel = (map: Pixels, u: number, v: number) => (Math.min(map.height - 1, Math.floor(v * map.height)) * map.width + Math.min(map.width - 1, Math.floor(u * map.width))) * 4;

/** The share of lookups that read another colour through the new UVs than the mesh's own map has there: `perTriangle`
 * points of every triangle, on every map. Points within a hundredth of a texel of a texel's edge are left out, since
 * rounding may put them on either side. */
export function wrongTexels(before: Baked, after: Pick<Baked, "uv" | "maps">, perTriangle = 8): Record<Kind, number> & { read: number } {
  const wrong = { colour: 0, normal: 0, rough: 0 }, total = { colour: 0, normal: 0, rough: 0 };
  let state = 1;
  const random = () => ((state = (state * 48271) % 2147483647) / 2147483647);
  const inside = (value: number) => { const part = value - Math.floor(value); return part > 0.01 && part < 0.99; };
  for (let t = 0; t < before.uv.length; t += 6) for (let s = 0; s < perTriangle; s += 1) {
    let a = random(), b = random();
    if (a + b > 1) [a, b] = [1 - a, 1 - b];
    const at = (uv: number[], k: 0 | 1) => uv[t + k]! * (1 - a - b) + uv[t + 2 + k]! * a + uv[t + 4 + k]! * b;
    const [u, v, nu, nv] = [at(before.uv, 0), at(before.uv, 1), at(after.uv, 0), at(after.uv, 1)];
    for (const kind of KINDS) {
      const own = before.maps[kind], packed = after.maps[kind];
      if (!inside(u * own.width) || !inside(v * own.height)) continue;
      total[kind] += 1;
      const from = texel(own, u, v), to = texel(packed, nu, nv);
      if ([0, 1, 2].some((k) => own.pixels[from + k] !== packed.pixels[to + k])) wrong[kind] += 1;
    }
  }
  return { colour: wrong.colour / total.colour, normal: wrong.normal / total.normal, rough: wrong.rough / total.rough, read: total.colour + total.normal + total.rough };
}

/** The most a pixel differs in any channel, and the share that differs. */
export function pixelDifference(a: Pixels, b: Pixels) {
  if (a.width !== b.width || a.height !== b.height) return { largest: 255, share: 1 };
  let largest = 0, count = 0;
  for (let i = 0; i < a.pixels.length; i += 4) {
    const difference = Math.max(...[0, 1, 2].map((k) => Math.abs(a.pixels[i + k]! - b.pixels[i + k]!)));
    if (difference) count += 1;
    largest = Math.max(largest, difference);
  }
  return { largest, share: count / (a.width * a.height) };
}

// --- Stone colour (Grade Stone) -------------------------------------------------------------------------------------

/** OKLab of every texel by Ottosson's published matrices, written out here and not taken from the grade (adapters/blender/stone_grade.py). */
function oklab({ pixels }: Pixels) {
  const linear = (value: number) => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }, lab: number[][] = [];
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b] = [linear(pixels[i]!), linear(pixels[i + 1]!), linear(pixels[i + 2]!)];
    const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt);
    lab.push([0.2104542553 * l! + 0.793617785 * m! - 0.0040720468 * s!, 1.9779984951 * l! - 2.428592205 * m! + 0.4505937099 * s!, 0.0259040371 * l! + 0.7827717662 * m! - 0.808675766 * s!]);
  }
  return lab;
}
/** What the art direction asks of stone, measured: the most chroma of any texel, how far a texel's colour is from its
 * right neighbour's (speckle), and the hue of the mean colour in degrees. */
export function stoneColour(map: Pixels) {
  const lab = oklab(map), mean = (k: number) => lab.reduce((sum, texel) => sum + texel[k]!, 0) / lab.length;
  let speckle = 0, pairs = 0;
  for (let i = 0; i + 1 < lab.length; i += 1) if ((i + 1) % map.width) { speckle += Math.hypot(lab[i]![1]! - lab[i + 1]![1]!, lab[i]![2]! - lab[i + 1]![2]!); pairs += 1; }
  return { lightness: lab.map((texel) => texel[0]!), chroma: lab.reduce((most, [, a, b]) => Math.max(most, Math.hypot(a!, b!)), 0), speckle: speckle / pairs, hue: (Math.atan2(mean(2), mean(1)) * 180) / Math.PI };
}
/** The style check's limit for stone (docs/style-conformance.md), and the hue the grade draws stone towards. */
export const STONE_CHROMA = 0.035, STONE_HUE = 85;
