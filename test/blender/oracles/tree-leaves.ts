// A tree's leaves, read from a GLB alone: the same way for the Tree group's cards and for the MTree source's outlines.
import { readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";

type Vec = [number, number, number];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const size = (a: number[]) => Math.hypot(...a);

/** One leaf: a flat piece of the mesh that hangs together. y is up. */
export type Leaf = {
  /** Square metres, the middle of its points, and how long it is along its longer side. */
  area: number; middle: Vec; length: number;
  /** Its face's direction, of length 1, turned so that it looks up rather than down, and how far it is from flat, as the largest distance of a point from its plane. */
  normal: Vec; bent: number;
  /** Its corners, and per corner its UV, V counted from the bottom of the picture, or undefined without UVs. */
  points: Vec[]; uvs: [number, number][] | undefined;
  triangles: number;
};

/**
 * The leaves in the GLB: the pieces of every primitive whose material is called one of `materials`. `nudge` moves every
 * corner that many metres away from its leaf's middle before anything is measured: how much a leaf's size can be off
 * when its corners are stored to that precision.
 */
export async function readLeaves(glb: string, materials = ["Leaf", "Leaves"], nudge = 0): Promise<Leaf[]> {
  const document = await new NodeIO().readBinary(new Uint8Array(await readFile(glb))), leaves: Leaf[] = [];
  for (const primitive of document.getRoot().listMeshes().flatMap((made) => made.listPrimitives())) {
    if (!materials.includes(primitive.getMaterial()?.getName() ?? "")) continue;
    const position = primitive.getAttribute("POSITION")!, uv = primitive.getAttribute("TEXCOORD_0"), index = primitive.getIndices()!.getArray()!;
    // A primitive may share its vertices with another: only those its own triangles use belong to a leaf.
    const parent = new Map<number, number>(), find = (i: number): number => { let at = i; while (parent.get(at) !== at) at = parent.get(at)!; parent.set(i, at); return at; };
    for (let i = 0; i < index.length; i += 3) {
      for (const corner of [index[i]!, index[i + 1]!, index[i + 2]!]) if (!parent.has(corner)) parent.set(corner, corner);
      parent.set(find(index[i]!), find(index[i + 1]!));
      parent.set(find(index[i]!), find(index[i + 2]!));
    }
    const pieces = new Map<number, { corners: Set<number>; faces: [number, number, number][] }>();
    for (let i = 0; i < index.length; i += 3) {
      const corners: [number, number, number] = [index[i]!, index[i + 1]!, index[i + 2]!], piece = pieces.get(find(corners[0])) ?? { corners: new Set<number>(), faces: [] };
      piece.faces.push(corners);
      for (const corner of corners) piece.corners.add(corner);
      pieces.set(find(corners[0]), piece);
    }
    for (const piece of pieces.values()) {
      const corners = [...piece.corners].sort((a, b) => a - b), stored = corners.map((corner) => position.getElement(corner, []) as Vec);
      const centre = (of: Vec[]) => of.reduce((sum, p) => [sum[0] + p[0] / of.length, sum[1] + p[1] / of.length, sum[2] + p[2] / of.length] as Vec, [0, 0, 0] as Vec);
      // Nudged, every corner lies that much further from the leaf's middle.
      const from = centre(stored), points = stored.map((p) => { const out = sub(p, from), far = size(out) || 1; return [p[0] + (out[0] / far) * nudge, p[1] + (out[1] / far) * nudge, p[2] + (out[2] / far) * nudge] as Vec; });
      const middle = centre(points), at = new Map(corners.map((corner, i) => [corner, points[i]!]));
      let area = 0, summed: Vec = [0, 0, 0];
      for (const [a, b, c] of piece.faces) { const across = cross(sub(at.get(b)!, at.get(a)!), sub(at.get(c)!, at.get(a)!)); area += size(across) / 2; summed = [summed[0] + across[0], summed[1] + across[1], summed[2] + across[2]]; }
      const long = size(summed) || 1, up = summed[1] < 0 ? -1 : 1, normal = summed.map((v) => (v / long) * up) as Vec;
      // Its length is how far it reaches along the line between its two points that are furthest apart, set straight
      // by its other points: a card is as long as its side then, not as its diagonal.
      let far: Vec = [0, 0, 0];
      for (const a of points) for (const b of points) if (size(sub(a, b)) > size(far)) far = sub(a, b);
      let axis = far.map((v) => v / (size(far) || 1)) as Vec;
      for (let round = 0; round < 8; round += 1) {
        const next = points.reduce((sum, p) => { const d = sub(p, middle), along = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2]; return [sum[0] + d[0] * along, sum[1] + d[1] * along, sum[2] + d[2] * along] as Vec; }, [0, 0, 0] as Vec);
        axis = next.map((v) => v / (size(next) || 1)) as Vec;
      }
      const reach = points.map((p) => p[0] * axis[0] + p[1] * axis[1] + p[2] * axis[2]), length = Math.max(...reach) - Math.min(...reach);
      const bent = Math.max(...points.map((p) => Math.abs(sub(p, middle).reduce((sum, v, i) => sum + v * normal[i]!, 0))));
      leaves.push({ area, middle, length, normal, bent, triangles: piece.faces.length, points, uvs: uv ? corners.map((corner) => { const [u, v] = uv.getElement(corner, []) as [number, number]; return [u, 1 - v]; }) : undefined });
    }
  }
  return leaves;
}

/** Slices of height a tree's leaves are counted in, from the ground to `top`, and steps of 15 degrees for how they face. */
export const SLICES = 10, FACINGS = 6;

/**
 * What a tree's leaves are like, as numbers to compare by test/oracle-parity.ts: how many, their size, how much leaf
 * there is at each height (`top` is the height the slices reach to), and how their faces lie: the share of them in
 * each step of 15 degrees from level, their mean tilt, and how evenly they look all round (0 is evenly, 1 all one way).
 */
export function measureLeaves(leaves: Leaf[], top: number): Record<string, number[]> {
  const mean = (values: number[]) => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : 0);
  const area = Array.from({ length: SLICES }, () => 0), facing = Array.from({ length: FACINGS }, () => 0), round: [number, number] = [0, 0];
  const tilts = leaves.map(({ normal }) => (Math.acos(Math.min(1, normal[1])) * 180) / Math.PI);
  for (const [i, leaf] of leaves.entries()) {
    area[Math.max(0, Math.min(SLICES - 1, Math.floor((leaf.middle[1] / top) * SLICES)))]! += leaf.area;
    facing[Math.min(FACINGS - 1, Math.floor(tilts[i]! / (90 / FACINGS)))]! += 1 / leaves.length;
    // A level leaf looks no way round. A tilted one looks where its face leans.
    const lean = Math.hypot(leaf.normal[0], leaf.normal[2]);
    if (lean > 1e-6) { round[0] += leaf.normal[0] / lean; round[1] += leaf.normal[2] / lean; }
  }
  return {
    leaves: [leaves.length], "leaf area": [mean(leaves.map((leaf) => leaf.area))], "leaf length": [mean(leaves.map((leaf) => leaf.length))],
    "leaf area in all": [leaves.reduce((sum, leaf) => sum + leaf.area, 0)], "leaf area by height": area, "leaves facing": facing, "leaf tilt": [mean(tilts)],
    "leaves one way round": [leaves.length ? Math.hypot(...round) / leaves.length : 0],
  };
}
