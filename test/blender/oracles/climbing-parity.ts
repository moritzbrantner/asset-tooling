// What the comparison of Climbing Stems and Ivy Leaves with TreeGen Studio shares (asset-tooling#1563,
// docs/oracle-parity.md): the things both climb, TreeGen Studio's own stems and leaves on them, and one measure for both.
// Everything is in glTF's frame, in metres with +Y up, which is TreeGen Studio's frame too.
import path from "node:path";
import { pathToFileURL } from "node:url";
import { writeFile } from "node:fs/promises";
import { Document, NodeIO } from "@gltf-transform/core";
import { serializeGeometrySidecar, type GeometrySidecar } from "../../../src/geometry-nodes.ts";
import { sha256Bytes } from "../../../src/hash.ts";
import { treegenStudio } from "../../../scripts/treegen-studio.ts";

export type Vec = [number, number, number];
export type Stem = { points: Vec[]; radii: number[]; level: number };
type Triangles = Vec[][];
type Surface = { raycast: unknown; nearest(x: number, y: number, z: number, reach: number): { distance: number; nx: number; ny: number; nz: number } | null };

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec) => Math.hypot(...a);
const unit = (a: Vec): Vec => { const l = length(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);

/** A closed upright body over an outline that runs against the clock seen from above. */
function prism(outline: [number, number][], bottom: number, top: number): Triangles {
  const at = ([x, z]: [number, number], y: number): Vec => [x, y, z], made: Triangles = [];
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    made.push([at(b, bottom), at(a, bottom), at(a, top)], [at(b, bottom), at(a, top), at(b, top)]);
    if (i > 1) made.push([at(outline[0]!, top), at(a, top), at(outline[i - 1]!, top)], [at(outline[0]!, bottom), at(outline[i - 1]!, bottom), at(a, bottom)]);
  });
  // Outwards, whichever way round the outline is.
  const middle: Vec = [mean(outline.map(([x]) => x)), (bottom + top) / 2, mean(outline.map(([, z]) => z))];
  const [a, b, c] = made[0]!;
  return dot(cross(sub(b!, a!), sub(c!, a!)), sub(a!, middle)) > 0 ? made : made.map(([p, q, r]) => [p!, r!, q!]);
}
const box = (x0: number, x1: number, z0: number, z1: number, top: number) => prism([[x0, z1], [x1, z1], [x1, z0], [x0, z0]], 0, top);

/** What is climbed, and where the vine is rooted on it. TreeGen Studio grows two main stems up to a height of 1.5 m and three above it. */
export const SURFACES: Record<string, { triangles: Triangles; foot: Vec; normal: Vec; height: number; spread: number; mains: number }> = {
  // Wider and higher than any vine gets.
  wall: { triangles: box(-5, 5, -.4, 0, 6), foot: [0, .02, 0], normal: [0, 0, 1], height: 3, spread: 1.2, mains: 3 },
  // Corners to go round, and a top to go over.
  pillar: { triangles: box(-.4, .4, -.8, 0, 2.2), foot: [.1, .02, 0], normal: [0, 0, 1], height: 3, spread: 1.2, mains: 3 },
  // A trunk of 24 sides.
  trunk: { triangles: prism(Array.from({ length: 24 }, (_, i): [number, number] => [.35 * Math.sin((i / 24) * 2 * Math.PI), .35 * Math.cos((i / 24) * 2 * Math.PI)]), 0, 6), foot: [0, .02, .35 * Math.cos(Math.PI / 24)], normal: [0, 0, 1], height: 4, spread: .8, mains: 3 },
  // Two walls that meet: an inside corner beside the foot.
  nook: { triangles: [...box(-4, .3, -.4, 0, 5), ...box(.3, .7, -.4, 3, 5)], foot: [0, .02, 0], normal: [0, 0, 1], height: 1.5, spread: .8, mains: 2 },
};

/** The surface as a GLB, for a run's Surface. */
export async function writeSurface(directory: string, name: string, triangles = SURFACES[name]!.triangles) {
  const document = new Document(), buffer = document.createBuffer();
  const primitive = document.createPrimitive().setAttribute("POSITION", document.createAccessor().setType("VEC3").setArray(new Float32Array(triangles.flat(2))).setBuffer(buffer))
    .setAttribute("NORMAL", document.createAccessor().setType("VEC3").setArray(new Float32Array(triangles.flatMap(([a, b, c]) => { const n = unit(cross(sub(b!, a!), sub(c!, a!))); return [n, n, n]; }).flat())).setBuffer(buffer))
    .setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint32Array(triangles.length * 3).map((_, i) => i)).setBuffer(buffer));
  document.createScene().addChild(document.createNode(name).setMesh(document.createMesh(name).addPrimitive(primitive)));
  await writeFile(path.join(directory, `${name}.glb`), await new NodeIO().writeBinary(document));
  return `${name}.glb`;
}
/** A foot as Blender counts, for a run's Foot. */
export const inBlender = ([x, y, z]: Vec): Vec => [x, -z, y];

const load = async (file: string) => import(pathToFileURL(path.join(await treegenStudio(), file)).href);
export async function oracleSurface(name: string): Promise<Surface> {
  const { createSurface } = await load("hanging/surface.js");
  return createSurface(new Float32Array(SURFACES[name]!.triangles.flat(2)));
}

/** TreeGen Studio's own woody stems: its growClimb, drawn by its stemPath. */
export async function oracleStems(name: string, seeds: number[]): Promise<Stem[][]> {
  const { growClimb, stemPath } = await load("hanging/climb.js"), surface = await oracleSurface(name), { foot, normal, height, spread } = SURFACES[name]!;
  return seeds.map((seed) => growClimb({ climb: height, spread, seed, roots: [[...foot, ...normal, .2]] }, surface).stems.map((stem: { depth: number }) => {
    const { path: points, radii } = stemPath(stem);
    return { points, radii, level: stem.depth };
  }));
}

/** The stems of a run, from the sidecar of its Stems. */
export function stemsOf(sidecar: { curves: { offsets: number[]; positions: number[]; pointAttributes: { name: string; data: (number | boolean)[] }[] } | null }): Stem[] {
  const { offsets, positions, pointAttributes } = sidecar.curves!, data = (name: string) => pointAttributes.find((each) => each.name === name)!.data as number[];
  return offsets.slice(1).map((end, i) => {
    const at = Array.from({ length: end - offsets[i]! }, (_, k) => offsets[i]! + k);
    return { points: at.map((k) => positions.slice(k * 3, k * 3 + 3) as Vec), radii: at.map((k) => data("radius")[k]!), level: data("level")[at[0]!]! };
  });
}

const metres = ({ points }: Stem) => points.slice(1).reduce((sum, p, i) => sum + length(sub(p, points[i]!)), 0);

/** What a vine measures. `foot` is where it is rooted. */
export function measureStems(stems: Stem[], name: string): Record<string, number> {
  const { foot, height } = SURFACES[name]!, of = (level: number) => stems.filter((stem) => (level < 2 ? stem.level === level : stem.level >= 2));
  const points = stems.flatMap((stem) => stem.points), total = stems.reduce((sum, stem) => sum + metres(stem), 0);
  const steps = (some: Stem[]) => some.flatMap((stem) => stem.points.slice(1).map((p, i) => unit(sub(p, stem.points[i]!))));
  const bends = (some: Stem[]) => some.flatMap((stem) => { const way = steps([stem]); return way.slice(1).map((w, i) => Math.acos(Math.min(1, Math.max(-1, dot(w, way[i]!)))) * 180 / Math.PI); });
  const share = (test: (p: Vec) => boolean) => points.filter(test).length / Math.max(1, points.length), up = (p: Vec) => (p[1] - foot[1]) / height;
  return {
    stems: stems.length, shoots: of(1).length, twigs: of(2).length,
    metres: total, mainMetres: of(0).reduce((sum, stem) => sum + metres(stem), 0), shootMetres: of(1).reduce((sum, stem) => sum + metres(stem), 0), twigMetres: of(2).reduce((sum, stem) => sum + metres(stem), 0),
    shootLength: mean(of(1).map(metres)), twigLength: mean(of(2).map(metres)), shortest: Math.min(...stems.map(metres)),
    top: Math.max(...points.map((p) => p[1])), low: share((p) => up(p) < .25), midLow: share((p) => up(p) >= .25 && up(p) < .5), midHigh: share((p) => up(p) >= .5 && up(p) < .75), high: share((p) => up(p) >= .75),
    // Sideways: how wide it is, and how far it strays round the foot.
    wide: Math.max(...points.map((p) => p[0])) - Math.min(...points.map((p) => p[0])), stray: Math.sqrt(mean(points.map((p) => (p[0] - foot[0]) ** 2 + (p[2] - foot[2]) ** 2))),
    behind: share((p) => p[2] < foot[2] - .1), before: share((p) => p[2] > foot[2] + .1),
    mainRise: mean(steps(of(0)).map((w) => w[1])), shootRise: mean(steps(of(1)).map((w) => w[1])), twigRise: mean(steps(of(2)).map((w) => w[1])),
    mainBend: mean(bends(of(0))), shootBend: mean(bends(of(1))), twigBend: mean(bends(of(2))),
    mainThick: mean(of(0).map(({ radii }) => radii[0]!)), shootThick: mean(of(1).map(({ radii }) => radii[0]!)), twigThick: mean(of(2).map(({ radii }) => radii[0]!)),
    taper: mean(stems.map(({ radii }) => radii.at(-1)! / radii[0]!)),
  };
}

/** One leaf: where its stalk meets it, its size, which way its face looks and which way its tip points. */
export type Leaf = { at: Vec; size: number; face: Vec; tip: Vec };
/** How far a leaf's tip is from its stalk along it and down from its face, in sizes, as both sides build it. */
const ALONG = .9, DROP = .2, WIDE = 1.08;

/** A leaf from the middle and the two sides of its foot, and the middle of its tip. */
function leafOf(at: Vec, left: Vec, right: Vec, end: Vec): Leaf {
  const wide = sub(right, left), size = length(wide) / WIDE, way = sub(end, at).map((v) => v / size) as Vec, u = cross(unit(wide), way), k = ALONG ** 2 + DROP ** 2;
  return { at, size, face: unit(u.map((v, i) => (ALONG * v - DROP * way[i]!) / k) as Vec), tip: unit(way.map((v, i) => (ALONG * v + DROP * u[i]!) / k) as Vec) };
}

/**
 * TreeGen Studio's English ivy on a surface, climbing only: the leaves its growHanging builds. Its mesh starts with them, each a sheet of
 * three points by two to four. The thin shoots they grow on come next, as tubes of three sides whose rings have four points. */
export async function oracleLeaves(name: string, seeds: number[]): Promise<{ leaves: Leaf[]; shoots: Vec[][] }[]> {
  const { growHanging } = await load("hanging/grow.js"), surface = await oracleSurface(name), { foot, normal, height, spread } = SURFACES[name]!;
  return seeds.map((seed) => {
    const { position, index, leaves, shoots } = growHanging({ style: "Climb", climb: height, spread, seed, plants: [{ name: "English Ivy" }], roots: [[...foot, ...normal, .2]] }, surface);
    const point = (i: number) => [...position.subarray(i * 3, i * 3 + 3)] as Vec, made: Leaf[] = [];
    let first = 0, triangle = 0;
    while (made.length < leaves) {
      const rows = [1, 2, 3].find((n) => index[(triangle + n * 4) * 3] === first + 3 * (n + 1)) ?? 2;
      made.push(leafOf(point(first + 1), point(first), point(first + 2), point(first + rows * 3 + 1)));
      first += 3 * (rows + 1); triangle += rows * 4;
    }
    const lines = Array.from({ length: shoots }, () => {
      const ring = (i: number) => [0, 1, 2].map((k) => mean([0, 1, 2].map((corner) => point(first + i * 4 + corner)[k]!))) as Vec, line = [ring(0)];
      while (index[triangle * 3] === first + (line.length - 1) * 4) { line.push(ring(line.length)); triangle += 6; }
      first += line.length * 4;
      return line;
    });
    return { leaves: made, shoots: lines };
  });
}

/** The leaves of a run with Cards: four triangles each, told apart by their UVs. */
export async function cardLeaves(glb: string, material = "Ivy Leaf"): Promise<Leaf[]> {
  const primitive = (await new NodeIO().read(glb)).getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives()).find((each) => each.getMaterial()?.getName() === material)!;
  const position = primitive.getAttribute("POSITION")!, uv = primitive.getAttribute("TEXCOORD_0")!, index = primitive.getIndices()!, made: Leaf[] = [];
  for (let first = 0; first < index.getCount(); first += 12) {
    const at = (u: number, v: number) => {
      for (let i = first; i < first + 12; i += 1) { const [x, y] = uv.getElement(index.getScalar(i), []) as [number, number]; if (Math.abs(x - u) < .01 && Math.abs(1 - y - v) < .01) return position.getElement(index.getScalar(i), []) as Vec; }
      throw new Error("a card without its corners");
    };
    made.push(leafOf(at(.5, 0), at(0, 0), at(1, 0), at(.5, 1)));
  }
  return made;
}

/** What the leaves on a wall that looks along +Z measure. */
export function measureLeaves(leaves: Leaf[]): Record<string, number> {
  const spread = (values: number[]) => { const m = mean(values); return Math.sqrt(mean(values.map((v) => (v - m) ** 2))); }, of = (value: (leaf: Leaf) => number) => leaves.map(value);
  return {
    size: mean(of((leaf) => leaf.size)), sizeSpread: spread(of((leaf) => leaf.size)),
    faceOut: mean(of(({ face }) => face[2])), faceUp: mean(of(({ face }) => face[1])), faceUpSpread: spread(of(({ face }) => face[1])), faceSideSpread: spread(of(({ face }) => face[0])),
    tipDown: mean(of(({ tip }) => -tip[1])), tipDownSpread: spread(of(({ tip }) => tip[1])), tipOut: mean(of(({ tip }) => tip[2])), tipSideSpread: spread(of(({ tip }) => tip[0])),
    off: mean(of(({ at }) => at[2])), offSpread: spread(of(({ at }) => at[2])),
  };
}

/** Lines on a wall that looks along +Z, as the Stems of a run. A sidecar's positions are in glTF's frame, its attributes in Blender's. */
export async function writeLines(directory: string, name: string, lines: Vec[][]) {
  const document = new Document();
  document.createScene("empty");
  const glb = await new NodeIO().writeBinary(document), points = lines.flat();
  let at = 0;
  await writeFile(path.join(directory, `${name}.glb`), glb);
  await writeFile(path.join(directory, `${name}.geometry.json`), serializeGeometrySidecar({
    schema: "geometry-nodes-sidecar-v1", socket: "Stems", frame: "gltf", glb: { sha256: sha256Bytes(glb), byteLength: glb.byteLength }, mesh: null, instances: null, pointCloud: null,
    curves: {
      count: lines.length, pointCount: points.length, offsets: [0, ...lines.map((line) => (at += line.length))], types: lines.map(() => "POLY"), cyclic: lines.map(() => false), resolution: lines.map(() => 12), positions: points.flat(),
      pointAttributes: [{ name: "level", domain: "POINT", type: "INT", data: points.map(() => 1) }, { name: "surface_normal", domain: "POINT", type: "FLOAT_VECTOR", data: points.flatMap(() => inBlender([0, 0, 1])) }], curveAttributes: [],
    },
  } as GeometrySidecar));
  return { glb: `${name}.glb`, sidecar: `${name}.geometry.json` };
}
