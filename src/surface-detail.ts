// Shared surface detail (#1007, docs/surface-detail.md): a small set of seamless tiling detail normal maps for stone,
// bark, ground, plaster and wood, generated from procedural height fields (no photographs), and the per-kit fields that
// tell a renderer which map, scale, strength and moss or wetness mask each material uses. They feed render-engine's
// `DetailNormal`, `Moss` and `Wetness` on `StandardMaterial` (render-engine#314) and three-lighting's `LitMaterial`.
//
// The generators are pure and exact across JavaScript engines, as src/procedural-materials.ts's are: IEEE arithmetic,
// Math.floor/round/sqrt/abs/min/max and rust-kernels' hash-kernels v1; its periodic `fbm`, `gradientNoise` and `worley`
// make every field tile over the unit square.

import type { Document, Primitive } from "@gltf-transform/core";
import { deriveKey, pcg4dInto, unitF32 } from "./hash-kernels.ts";
import { normalFromHeight } from "./normal-from-height.ts";
import { fbm, gradientNoise, topBits, worley } from "./procedural-materials.ts";

/** The rolling release that ships the maps (`scripts/build-surface-detail.ts`). */
export const SURFACE_DETAIL_RELEASE = "surface-detail";
export const SURFACE_DETAIL_GENERATOR = "asset-tooling/surface-detail";
/** Bump when a map's pixels change for the same table entry. */
export const SURFACE_DETAIL_VERSION = 1;
/** The schema of the `surfaceDetail` block a kit descriptor carries (`kitSurfaceDetail`). */
export const SURFACE_DETAIL_FIELDS_SCHEMA = "surface-detail-fields-v1";
/** Texels per side of every map: about a millimetre a texel at the tiles below, and a quarter of #681's UASTC cap. */
export const DETAIL_MAP_SIZE = 512;
/**
 * The RMS slope of every map as authored (strength 1): the height field's slopes are scaled to it, so the maps use the
 * 8-bit range alike and `strength` alone sets how strong a material class reads.
 */
export const DETAIL_RMS_SLOPE = 0.45;
/** render-engine's `DetailNormal::new` fade, kept as the default: full to 8 m, gone and unsampled beyond 24 m. */
export const DETAIL_FADE = { start: 8, end: 24 } as const;

export const DETAIL_MAPS = ["stone-coursed", "stone-rough", "bark-broadleaf", "bark-conifer", "ground-soil-litter", "ground-gravel", "plaster", "wood-planks"] as const;
export type DetailMap = (typeof DETAIL_MAPS)[number];

/**
 * The set, one row per map: what it is for, the metres one repeat covers (`tileMetres`, for `uvScale`), the strength
 * recommended for its material class, and the generator seed. Directional maps say which way their grain runs.
 */
export const DETAIL_MAP_TABLE: Readonly<Record<DetailMap, { label: string; classes: readonly string[]; tileMetres: number; strength: number; seed: number; grain?: string }>> = {
  "stone-coursed": { label: "Dressed stone: pecked tooling pits, faint claw marks and grit", classes: ["dressed masonry", "carved stone", "paving"], tileMetres: 0.6, strength: 0.7, seed: 1007 },
  "stone-rough": { label: "Rough split stone: chips, fractures and grit", classes: ["rock", "boulders", "rubble", "rough-hewn blocks"], tileMetres: 0.8, strength: 0.85, seed: 1008 },
  "bark-broadleaf": { label: "Broadleaf bark: long fissures between ridges, oak and beech", classes: ["broadleaf trunks", "roots", "branches"], tileMetres: 0.5, strength: 0.9, seed: 1009, grain: "fissures run along V" },
  "bark-conifer": { label: "Conifer bark: flaking plates wider than tall, pine and yew", classes: ["conifer trunks", "yew"], tileMetres: 0.5, strength: 0.85, seed: 1010, grain: "plates stack along V" },
  "ground-soil-litter": { label: "Soil and litter: crumbs, clods and leaf fragments", classes: ["soil", "forest floor", "paths"], tileMetres: 0.75, strength: 0.7, seed: 1011 },
  "ground-gravel": { label: "Gravel: packed small pebbles in grit", classes: ["gravel", "scree", "shingle"], tileMetres: 0.6, strength: 0.8, seed: 1012 },
  plaster: { label: "Lime plaster: trowel undulation, sand grain and hairline crazing", classes: ["plaster", "render", "mortar"], tileMetres: 0.6, strength: 0.5, seed: 1013 },
  "wood-planks": { label: "Sawn wood: grain lines, fibres and small checks", classes: ["planks", "beams", "worked timber"], tileMetres: 0.4, strength: 0.55, seed: 1014, grain: "grain runs along U" },
};

export const detailMapKey = (map: DetailMap) => `${SURFACE_DETAIL_RELEASE}.${map}`;

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smoothstep = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/** A cell's hash as a uniform value in [0, 1), from its top 16 bits. */
const unitOf = (id: number) => topBits(id, 0, 16) / 65536;

/** A map's root stream, so two maps never share a lattice. */
function mapStream(map: DetailMap) {
  return Number(deriveKey(BigInt(DETAIL_MAP_TABLE[map].seed), SURFACE_DETAIL_GENERATOR, map) & 0xffffffffn);
}

type Field = (u: number, v: number, s: number) => number;

/** (u, v) displaced by up to `amount` tile units of `f`-per-tile fractal noise: periodic, so a warped lattice still tiles. */
function warp(u: number, v: number, f: number, amount: number, s: number): [number, number] {
  return [u + amount * fbm(u, v, f, f, 2, s), v + amount * fbm(u, v, f, f, 2, s + 7)];
}

/** The height fields (u, v in 0..1, periodic over the tile), unscaled: `detailHeight` normalises their slopes. */
const FIELDS: Readonly<Record<DetailMap, Field>> = {
  "stone-coursed": (u, v, s) => {
    const undulation = fbm(u, v, 3, 3, 3, s);
    const w = worley(u, v, 36, 36, .9, s + 101);
    const pitDepth = clamp01(1 - w.f1 / .42), pit = pitDepth * pitDepth * (unitOf(w.id) > .45 ? 1 : .25);
    // Claw-chisel marks across the face, along (1, -1): the coordinates stay on integer lattice periods, so they tile.
    const claw = gradientNoise((u + v) * 48, (u - v) * 4, 48, 4, s + 202);
    const grit = fbm(u, v, 96, 96, 2, s + 303);
    return .35 * undulation - .9 * pit + .16 * claw + .22 * grit;
  },
  "stone-rough": (u, v, s) => {
    const [wu, wv] = warp(u, v, 6, .03, s + 51);
    const base = fbm(u, v, 4, 4, 5, s);
    const ridge = 1 - Math.abs(gradientNoise(wu * 10, wv * 10, 10, 10, s + 11));
    // Fractures: the edges of a warped lattice, only where a coarse noise allows, so they run in broken lines, not a net.
    const crackCell = worley(wu, wv, 6, 6, 1, s + 21);
    const crack = (1 - smoothstep(0, .05, crackCell.f2 - crackCell.f1)) * smoothstep(.35, .6, fbm(u, v, 3, 3, 2, s + 61) * .5 + .5);
    // Chips: each cell of a finer lattice a tilted facet, its tilt from the cell's hash.
    const chip = worley(wu, wv, 18, 18, 1, s + 31);
    const facet = chip.dx * (unitOf(chip.id) - .5) * 2 + chip.dy * (topBits(chip.id, 16, 16) / 65536 - .5) * 2;
    const grit = fbm(u, v, 64, 64, 3, s + 41);
    return .55 * base + .2 * ridge - .45 * crack + .35 * facet + .2 * grit;
  },
  "bark-broadleaf": (u, v, s) => {
    // Cells 1/9 of the tile across and 1/2 along, warped: tall wavy ridges, fissures between them along V.
    const [wu, wv] = warp(u, v, 4, .025, s + 3);
    const w = worley(wu, wv, 9, 2, .8, s);
    const ridge = smoothstep(0, .3, w.f2 - w.f1);
    const streaks = fbm(u, v, 12, 2, 4, s + 1);
    const cross = fbm(u, v, 24, 24, 3, s + 2);
    return .9 * ridge + .3 * streaks + .15 * cross;
  },
  "bark-conifer": (u, v, s) => {
    // Irregular plates about 1/6 across and 1/5 along, warped, split by deep fissures and lifted at one edge like flakes.
    const [wu, wv] = warp(u, v, 5, .04, s + 3);
    const w = worley(wu, wv, 6, 5, 1, s);
    const fissure = smoothstep(0, .16, w.f2 - w.f1);
    const lift = w.dy * (.4 + .6 * unitOf(w.id));
    // Flakes within a plate: a finer warped lattice of shallow steps.
    const flake = worley(wu, wv, 18, 14, 1, s + 4);
    const step = smoothstep(0, .12, flake.f2 - flake.f1) * .5 + flake.dy * .3;
    const grit = fbm(u, v, 64, 64, 2, s + 2);
    return .85 * fissure + .3 * lift + .25 * step + .1 * grit;
  },
  "ground-soil-litter": (u, v, s) => {
    const clods = fbm(u, v, 5, 5, 4, s + 1);
    const crumbCell = worley(u, v, 40, 40, 1, s);
    const crumbRise = clamp01(1 - crumbCell.f1 / .55), crumb = crumbRise * crumbRise * (.5 + .5 * unitOf(crumbCell.id));
    // Litter: a few cells of a strongly warped coarse lattice carry a flat, ragged fragment with a soft raised edge.
    const [wu, wv] = warp(u, v, 9, .05, s + 3);
    const leafCell = worley(wu, wv, 8, 8, 1, s + 2);
    const leaf = unitOf(leafCell.id) < .3 ? smoothstep(.1, .2, leafCell.f2 - leafCell.f1) : 0;
    return .45 * clods + .4 * crumb + .25 * leaf;
  },
  "ground-gravel": (u, v, s) => {
    const w = worley(u, v, 22, 22, .9, s);
    const r = .42 + .18 * unitOf(w.id), d = w.f1 / r;
    const dome = d < 1 ? Math.sqrt(1 - d * d) : 0;
    const sand = fbm(u, v, 80, 80, 2, s + 1);
    return .9 * dome + .12 * sand;
  },
  plaster: (u, v, s) => {
    const trowel = .6 * fbm(u, v, 3, 3, 3, s) + .4 * gradientNoise(u * 2, v * 10, 2, 10, s + 1);
    const grain = fbm(u, v, 128, 128, 1, s + 2);
    // Hairline crazing on part of the tile only, along a warped lattice's edges.
    const [wu, wv] = warp(u, v, 6, .03, s + 4);
    const craze = worley(wu, wv, 5, 5, 1, s + 3);
    const hairline = (1 - smoothstep(0, .02, craze.f2 - craze.f1)) * smoothstep(.45, .6, fbm(u, v, 2, 2, 2, s + 5) * .5 + .5);
    return .5 * trowel + .25 * grain - .25 * hairline;
  },
  "wood-planks": (u, v, s) => {
    // Lines along U: the noise changes 48 times per tile across V and 3 times along U.
    const rings = gradientNoise(u * 3, v * 48 + 2 * fbm(u, v, 2, 2, 2, s + 3), 3, 48, s);
    const fibres = fbm(u, v, 6, 160, 2, s + 1);
    const checkCell = worley(u, v, 3, 24, .8, s + 2);
    const check = unitOf(checkCell.id) < .25 ? 1 - smoothstep(0, .05, checkCell.f2 - checkCell.f1) : 0;
    return .5 * rings + .35 * fibres - .4 * check;
  },
};

/** A map's unscaled height at tile coordinates (u, v); periodic with period 1 in both. */
export const detailHeightAt = (map: DetailMap, u: number, v: number) => FIELDS[map](u, v, mapStream(map));

/** A map's height field at `size`² texels (rows top first, texel centres), unscaled. */
export function detailHeightField(map: DetailMap, size = DETAIL_MAP_SIZE): Float64Array {
  const field = FIELDS[map], s = mapStream(map), h = new Float64Array(size * size);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) h[y * size + x] = field((x + .5) / size, (y + .5) / size, s);
  return h;
}

/** The RMS of a periodic field's central-difference slopes per texel. */
function rmsSlope(h: ArrayLike<number>, size: number) {
  let sum = 0;
  for (let y = 0; y < size; y += 1) {
    const up = ((y + size - 1) % size) * size, down = ((y + 1) % size) * size, row = y * size;
    for (let x = 0; x < size; x += 1) {
      const dx = (h[row + (x + 1) % size]! - h[row + (x + size - 1) % size]!) / 2, dy = (h[up + x]! - h[down + x]!) / 2;
      sum += dx * dx + dy * dy;
    }
  }
  return Math.sqrt(sum / (size * size));
}

/**
 * A map as canonical RGBA8: the tangent-space normal (OpenGL, +Y up the image, as glTF wants) with its slopes scaled to
 * `DETAIL_RMS_SLOPE`, and the height normalised to 0..1 (grey, for previews and bakes).
 */
export function generateDetailMap(map: DetailMap, size = DETAIL_MAP_SIZE) {
  const raw = detailHeightField(map, size);
  let lo = Infinity, hi = -Infinity;
  for (const value of raw) { if (value < lo) lo = value; if (value > hi) hi = value; }
  const height = new Float64Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) height[i] = (raw[i]! - lo) / (hi - lo);
  const strength = DETAIL_RMS_SLOPE / rmsSlope(height, size);
  const normal = normalFromHeight(height, size, strength);
  const grey = new Uint8Array(size * size * 4);
  for (let i = 0; i < height.length; i += 1) { grey[i * 4] = grey[i * 4 + 1] = grey[i * 4 + 2] = Math.round(height[i]! * 255); grey[i * 4 + 3] = 255; }
  return { size, normal, height: grey, slopeScale: strength };
}

// --- per-kit fields ---------------------------------------------------------------------------------------------------

/** Where a mask comes from, in three-lighting's notation (render-engine's `SurfaceMask::VertexColor(Channel::A)`). */
export type SurfaceMaskSource = "vertexColor.a";
/** render-engine's `Moss`, linear RGB. */
export type MossFields = { color: readonly [number, number, number]; perceptualRoughness: number; amount: number; facing: number; softness: number; flatten: number; mask: SurfaceMaskSource };
/** render-engine's `Wetness`; `height` (a shore line in world metres) is the consumer's, so it is left out. */
export type WetnessFields = { amount: number; darkening: number; perceptualRoughness: number; mask: SurfaceMaskSource };

/**
 * Greyhaven moss (mmorpg docs/ART_DIRECTION.md): between the guide's olive and sap green, a little less saturated than
 * render-engine's `Moss::FOREST`, on ledges, broken tops and tilted faces rather than only flat tops.
 */
export const GREYHAVEN_MOSS: MossFields = { color: [.07, .1, .035], perceptualRoughness: .9, amount: 1, facing: .35, softness: .25, flatten: .6, mask: "vertexColor.a" };
/** render-engine's `Wetness::SOAKED`, by a mask. */
export const SOAKED: WetnessFields = { amount: 1, darkening: .45, perceptualRoughness: .15, mask: "vertexColor.a" };

/**
 * A per-vertex mask, written to `COLOR_0`'s alpha (free on opaque materials; render-engine's vertex colour tints only
 * RGB). Moss grows in clumps, never as a sheet (#1007, mmorpg#1749's review): the mask is `clump × cluster × where`,
 *
 * - `clump`: object-space noise of `clumpMetres` above `clumpThreshold`, a narrow step, so a vertex is mostly in or out;
 * - `cluster`: a coarser noise of `clusterMetres`, so clumps gather in some parts of a piece and leave others bare;
 * - `where`: `open` on open faces, plus `edge` at creases (edges, corners and the joints between blocks, where the
 *   faces meeting at a position disagree), plus `ground` within the damp band at the piece's foot.
 *
 * The band is `min(reach, groundShare × height)` of the piece's own height, since a kit does not know the ground it
 * will stand on, and it fades out with `tall` (no band on pieces under `shortHeight`, all of it from `tallHeight`):
 * drums, lids, caps and other short or stacked pieces get only the sparse clumps at their edges. Short pieces also
 * take half the open term. Every level gets its mask from its own positions and creases.
 */
export type VertexMaskRule = {
  clumpMetres: number; clumpThreshold: number; clusterMetres: number;
  open: number; edge: number; ground: number; reach: number; groundShare: number; shortHeight: number; tallHeight: number;
};
export const RUIN_MOSS_MASK: VertexMaskRule = {
  clumpMetres: .45, clumpThreshold: .54, clusterMetres: 1.8,
  open: .35, edge: .6, ground: .6, reach: 1.2, groundShare: .25, shortHeight: 1, tallHeight: 2.5,
};

/** How one material of a kit takes surface detail. */
export type MaterialSurfaceDetail = {
  map: DetailMap;
  /** The recommended strength; the map's class default when absent. */
  strength?: number;
  moss?: { fields: MossFields; mask: VertexMaskRule };
  wetness?: { fields: WetnessFields; mask: VertexMaskRule };
};
/** A kit's surface detail, by material name; `seed` keys its masks' noise. */
export type KitSurfaceDetailSpec = { seed: string; materials: Readonly<Record<string, MaterialSurfaceDetail>> };

/** Smooth 3D value noise in 0..1 at `p` (lattice units), two octaves. */
function valueNoise3(x: number, y: number, z: number, s: number) {
  const lanes = new Uint32Array(4);
  const at = (i: number, j: number, k: number, o: number) => { pcg4dInto(lanes, i >>> 0, j >>> 0, k >>> 0, (s + o) >>> 0); return unitF32(lanes[0]!); };
  let sum = 0, amp = 1, norm = 0;
  for (let o = 0; o < 2; o += 1) {
    const f = 2 ** o, px = x * f, py = y * f, pz = z * f;
    const ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
    const fx = smoothstep(0, 1, px - ix), fy = smoothstep(0, 1, py - iy), fz = smoothstep(0, 1, pz - iz);
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
    const c = (dx: number, dy: number, dz: number) => at(ix + dx, iy + dy, iz + dz, o * 7919);
    const v = lerp(
      lerp(lerp(c(0, 0, 0), c(1, 0, 0), fx), lerp(c(0, 1, 0), c(1, 1, 0), fx), fy),
      lerp(lerp(c(0, 0, 1), c(1, 0, 1), fx), lerp(c(0, 1, 1), c(1, 1, 1), fx), fy), fz);
    sum += amp * v; norm += amp; amp *= .5;
  }
  return sum / norm;
}

/** The stream of a kit's masks. */
const maskStream = (seed: string) => Number(deriveKey(0n, `${SURFACE_DETAIL_GENERATOR}/mask`, seed) & 0xffffffffn);

/** A piece's vertical extent: its lowest y and its height. */
export type PieceFrame = { floor: number; height: number };

/**
 * The mask `rule` at object-space point `p` of a piece, with `crease` (0 on an open face, 1 where the faces meeting
 * at `p` turn by 25° or more).
 */
export function vertexMaskValue(rule: VertexMaskRule, p: readonly number[], crease: number, piece: PieceFrame, stream: number) {
  const tall = smoothstep(rule.shortHeight, rule.tallHeight, piece.height);
  const reach = Math.max(1e-3, Math.min(rule.reach, rule.groundShare * piece.height));
  const ground = (1 - smoothstep(0, reach, p[1]! - piece.floor)) * tall;
  const clumpNoise = valueNoise3(p[0]! / rule.clumpMetres, p[1]! / rule.clumpMetres, p[2]! / rule.clumpMetres, stream);
  const clump = smoothstep(rule.clumpThreshold, rule.clumpThreshold + .06, clumpNoise);
  const cluster = smoothstep(.38, .58, valueNoise3(p[0]! / rule.clusterMetres, p[1]! / rule.clusterMetres, p[2]! / rule.clusterMetres, stream + 104729));
  const where = rule.open * (.5 + .5 * tall) + rule.edge * crease + rule.ground * ground;
  return clamp01(clump * cluster * where);
}

/** The lowest y and the height of every position in the document. */
function pieceFrame(document: Document): PieceFrame {
  let floor = Infinity, top = -Infinity;
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const position = primitive.getAttribute("POSITION")!;
    for (let i = 0, p = [0, 0, 0]; i < position.getCount(); i += 1) {
      const y = position.getElement(i, p)[1]!;
      floor = Math.min(floor, y); top = Math.max(top, y);
    }
  }
  return { floor, height: top - floor };
}

/** A position quantized to a millimetre, as a map key. */
const positionKey = (p: readonly number[]) => `${Math.round(p[0]! * 1000)},${Math.round(p[1]! * 1000)},${Math.round(p[2]! * 1000)}`;

/**
 * Every position's crease, 0..1: how far the faces meeting there (in every primitive, across split vertices) turn
 * away from their mean, from 0 below about 18° to 1 above about 37°. Edges, corners and the joints between blocks.
 */
function creases(document: Document) {
  const normals = new Map<string, number[]>();
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const position = primitive.getAttribute("POSITION")!, indices = primitive.getIndices();
    const count = indices ? indices.getCount() : position.getCount();
    const index = (i: number) => (indices ? indices.getScalar(i) : i);
    for (let i = 0; i + 2 < count; i += 3) {
      const corners = [index(i), index(i + 1), index(i + 2)].map((v) => position.getElement(v, [0, 0, 0]));
      const [a, b, c] = corners as [number[], number[], number[]];
      const e = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], f = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
      const n = [e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!];
      const length = Math.hypot(n[0]!, n[1]!, n[2]!);
      if (length < 1e-12) continue;
      for (const corner of corners) {
        const key = positionKey(corner);
        const list = normals.get(key) ?? [];
        list.push(n[0]! / length, n[1]! / length, n[2]! / length);
        normals.set(key, list);
      }
    }
  }
  const crease = new Map<string, number>();
  for (const [key, list] of normals) {
    let mx = 0, my = 0, mz = 0;
    for (let i = 0; i < list.length; i += 3) { mx += list[i]!; my += list[i + 1]!; mz += list[i + 2]!; }
    const length = Math.hypot(mx, my, mz) || 1;
    let least = 1;
    for (let i = 0; i < list.length; i += 3) least = Math.min(least, (list[i]! * mx + list[i + 1]! * my + list[i + 2]! * mz) / length);
    crease.set(key, smoothstep(.05, .2, 1 - least));
  }
  return crease;
}

/** The primitive's COLOR_0 as normalized unsigned-byte VEC4 (white where it had none), ready for an alpha. */
function rgbaColour(document: Document, primitive: Primitive) {
  const position = primitive.getAttribute("POSITION")!;
  const current = primitive.getAttribute("COLOR_0");
  if (current && current.getType() === "VEC4") return current;
  const rgba = new Uint8Array(position.getCount() * 4).fill(255);
  if (current) for (let i = 0, c = [0, 0, 0]; i < current.getCount(); i += 1) {
    current.getElement(i, c);
    for (let k = 0; k < 3; k += 1) rgba[i * 4 + k] = Math.round(clamp01(c[k]!) * 255);
  }
  const colour = document.createAccessor().setType("VEC4").setArray(rgba).setNormalized(true).setBuffer(position.getBuffer());
  primitive.setAttribute("COLOR_0", colour);
  return colour;
}

/**
 * Writes each masked material's moss (or wetness) mask into `COLOR_0`'s alpha of its primitives, in place. A
 * primitive keeps its own COLOR_0 accessor (a shared one would take the last material's mask). Returns how many
 * vertices it wrote.
 */
export function writeVertexMasks(document: Document, spec: KitSurfaceDetailSpec) {
  const stream = maskStream(spec.seed), piece = pieceFrame(document);
  let crease: Map<string, number> | undefined;
  let written = 0;
  const seen = new Set<unknown>();
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const detail = spec.materials[primitive.getMaterial()?.getName() ?? ""];
    const rule = detail?.moss?.mask ?? detail?.wetness?.mask;
    if (!rule) continue;
    let colour = rgbaColour(document, primitive);
    if (seen.has(colour)) {
      colour = colour.clone();
      primitive.setAttribute("COLOR_0", colour);
    }
    seen.add(colour);
    crease ??= creases(document);
    const position = primitive.getAttribute("POSITION")!;
    for (let i = 0, p = [0, 0, 0], c = [0, 0, 0, 0]; i < position.getCount(); i += 1) {
      position.getElement(i, p);
      colour.getElement(i, c);
      c[3] = vertexMaskValue(rule, p, crease.get(positionKey(p)) ?? 0, piece, stream);
      colour.setElement(i, c);
      written += 1;
    }
  }
  return written;
}

/**
 * How much of a masked document moss covers, as render-engine draws it with the geometric normal (the normal map and
 * the placement's tilt aside): per triangle `smoothstep(facing ± softness, up) × amount × mean mask`. `surface` is
 * that factor's area-weighted mean over every mossed material's triangles; `tops` the share of up-facing area
 * (up above 0.7) whose factor is above 0.5, the sheet a player sees on lids, caps and ledges.
 */
export function mossCoverage(document: Document, spec: KitSurfaceDetailSpec, up: readonly [number, number, number] = [0, 1, 0]) {
  let area = 0, moss = 0, topArea = 0, topMossy = 0;
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const fields = spec.materials[primitive.getMaterial()?.getName() ?? ""]?.moss?.fields;
    const colour = primitive.getAttribute("COLOR_0");
    if (!fields || !colour) continue;
    const position = primitive.getAttribute("POSITION")!, indices = primitive.getIndices();
    const count = indices ? indices.getCount() : position.getCount();
    const index = (i: number) => (indices ? indices.getScalar(i) : i);
    for (let i = 0; i + 2 < count; i += 3) {
      const v = [index(i), index(i + 1), index(i + 2)];
      const [a, b, c] = v.map((k) => position.getElement(k, [0, 0, 0])) as [number[], number[], number[]];
      const e = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], f = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
      const n = [e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!];
      const length = Math.hypot(n[0]!, n[1]!, n[2]!);
      if (length < 1e-12) continue;
      const facing = (n[0]! * up[0] + n[1]! * up[1] + n[2]! * up[2]) / length;
      const mask = v.reduce((sum, k) => sum + colour.getElement(k, [0, 0, 0, 0])[3]!, 0) / 3;
      const factor = smoothstep(fields.facing - fields.softness, fields.facing + fields.softness, facing) * fields.amount * mask;
      area += length / 2; moss += factor * length / 2;
      if (facing > .7) { topArea += length / 2; if (factor > .5) topMossy += length / 2; }
    }
  }
  return { surface: area > 0 ? moss / area : 0, tops: topArea > 0 ? topMossy / topArea : 0 };
}

/**
 * Metres of surface per unit of TEXCOORD_0, by material name: the square root of the summed world area over the summed
 * UV area of the material's triangles. A detail map of `tileMetres` then wants `uvScale = metresPerUv / tileMetres`.
 */
export function metresPerUv(document: Document): Record<string, number> {
  const sums = new Map<string, { world: number; uv: number }>();
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const name = primitive.getMaterial()?.getName();
    const uv = primitive.getAttribute("TEXCOORD_0");
    if (!name || !uv) continue;
    const position = primitive.getAttribute("POSITION")!;
    const indices = primitive.getIndices();
    const count = indices ? indices.getCount() : position.getCount();
    const index = (i: number) => (indices ? indices.getScalar(i) : i);
    const sum = sums.get(name) ?? { world: 0, uv: 0 };
    const a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0], ta = [0, 0], tb = [0, 0], tc = [0, 0];
    for (let i = 0; i + 2 < count; i += 3) {
      position.getElement(index(i), a); position.getElement(index(i + 1), b); position.getElement(index(i + 2), c);
      uv.getElement(index(i), ta); uv.getElement(index(i + 1), tb); uv.getElement(index(i + 2), tc);
      const e = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], f = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
      sum.world += Math.hypot(e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!) / 2;
      sum.uv += Math.abs((tb[0]! - ta[0]!) * (tc[1]! - ta[1]!) - (tc[0]! - ta[0]!) * (tb[1]! - ta[1]!)) / 2;
    }
    sums.set(name, sum);
  }
  return Object.fromEntries([...sums].filter(([, sum]) => sum.uv > 0).map(([name, sum]) => [name, Math.sqrt(sum.world / sum.uv)]));
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/** The fields of one material: its detail normal (map, entry key, uvScale, strength, fade) and moss or wetness. */
function materialFields(detail: MaterialSurfaceDetail, mpu: number) {
  const map = DETAIL_MAP_TABLE[detail.map];
  return {
    detailNormal: {
      map: detail.map, key: detailMapKey(detail.map), tileMetres: map.tileMetres, uvScale: round2(mpu / map.tileMetres),
      strength: detail.strength ?? map.strength, fadeStart: DETAIL_FADE.start, fadeEnd: DETAIL_FADE.end,
    },
    ...(detail.moss ? { moss: detail.moss.fields } : {}),
    ...(detail.wetness ? { wetness: detail.wetness.fields } : {}),
  };
}

/**
 * A kit descriptor's surface detail. `fields` is the top-level `surfaceDetail` block: per material the detail normal
 * (its `uvScale` from the area-weighted texel density of every entry's LOD0) and moss or wetness with its mask.
 * `entries` gives each entry's own `surfaceDetail` (`{ <material>: { uvScale } }`), for a consumer that makes a material
 * per entry: pieces packed into one atlas can differ in texel density. Every field is additive and optional.
 */
export function kitSurfaceDetail(spec: KitSurfaceDetailSpec, lod0: Readonly<Record<string, Document>>) {
  const totals = new Map<string, { world: number; uv: number }>();
  const entries: Record<string, Record<string, { uvScale: number }>> = {};
  for (const [key, document] of Object.entries(lod0)) {
    const density = metresPerUv(document);
    const own: Record<string, { uvScale: number }> = {};
    for (const [name, mpu] of Object.entries(density)) {
      const detail = spec.materials[name];
      if (!detail) continue;
      own[name] = { uvScale: round2(mpu / DETAIL_MAP_TABLE[detail.map].tileMetres) };
      // Weight by the entry's world area of the material: mpu² is world / uv, so add world with uv = world / mpu².
      const area = materialArea(document, name);
      const total = totals.get(name) ?? { world: 0, uv: 0 };
      total.world += area; total.uv += area / (mpu * mpu);
      totals.set(name, total);
    }
    if (Object.keys(own).length) entries[key] = own;
  }
  const materials = Object.fromEntries(Object.entries(spec.materials).filter(([name]) => totals.has(name)).map(([name, detail]) => {
    const total = totals.get(name)!;
    return [name, materialFields(detail, Math.sqrt(total.world / total.uv))];
  }));
  return {
    fields: {
      schema: SURFACE_DETAIL_FIELDS_SCHEMA, release: SURFACE_DETAIL_RELEASE, doc: "docs/surface-detail.md",
      uvScale: "repeats of the detail map per unit of TEXCOORD_0 (render-engine DetailNormal::uv_scale): metresPerUv / tileMetres; an entry's own surfaceDetail gives its exact value",
      masks: "vertexColor.a: COLOR_0's alpha (render-engine SurfaceMask::VertexColor(Channel::A)); 1 where a material has no mask",
      materials,
    },
    entries,
  };
}

/** The world area of a material's triangles in a document. */
function materialArea(document: Document, name: string) {
  let area = 0;
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    if (primitive.getMaterial()?.getName() !== name) continue;
    const position = primitive.getAttribute("POSITION")!, indices = primitive.getIndices();
    const count = indices ? indices.getCount() : position.getCount();
    const index = (i: number) => (indices ? indices.getScalar(i) : i);
    for (let i = 0, a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0]; i + 2 < count; i += 3) {
      position.getElement(index(i), a); position.getElement(index(i + 1), b); position.getElement(index(i + 2), c);
      const e = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], f = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
      area += Math.hypot(e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!) / 2;
    }
  }
  return area;
}
