// The port check of fence and wall pieces on built GLBs (docs/fence-wall-kit.md), shared by the fence-wall family's
// test and the zoo-scenery junction pieces' (#1301): pieces keep their cell, leave their port planes open, have
// exactly the port points an independent formula gives, and every joint the grid allows meets in one edge loop.
import assert from "node:assert/strict";
import type { Document } from "@gltf-transform/core";
import { FENCE_WALL_PIECES, type FenceWallPiece } from "../src/fence-wall-recipe.ts";

/** Ports per piece and quarter turn, written out by hand (counter-clockwise from above: east turns to north). */
const E = "east", N = "north", W = "west", S = "south";
const PORT_TABLE: Record<FenceWallPiece, string[][]> = {
  end: [[E], [N], [W], [S]],
  straight: [[E, W], [N, S], [E, W], [N, S]],
  corner: [[E, N], [N, W], [W, S], [E, S]],
  tee: [[E, N, W], [N, W, S], [E, W, S], [E, N, S]],
  cross: [[E, N, W, S], [E, N, W, S], [E, N, W, S], [E, N, W, S]],
};
const OUT: Record<string, [number, number]> = { east: [1, 0], north: [0, -1], west: [-1, 0], south: [0, 1] };
const BACK: Record<string, string> = { east: W, west: E, north: S, south: N };

/** One triangle corner; untextured pieces have no `uv`. */
export type Corner = { p: number[]; n: number[]; uv?: number[]; material: string };

/** Every triangle corner of a GLB's meshes, in the piece's frame. */
export function corners(document: Document): Corner[][] {
  const out: Corner[][] = [];
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const position = primitive.getAttribute("POSITION")!, normal = primitive.getAttribute("NORMAL")!, uv = primitive.getAttribute("TEXCOORD_0");
    const indices = primitive.getIndices()!, material = primitive.getMaterial()?.getName() ?? "";
    for (let i = 0; i < indices.getCount(); i += 3) {
      out.push([0, 1, 2].map((k) => {
        const v = indices.getScalar(i + k);
        return { p: position.getElement(v, [0, 0, 0]), n: normal.getElement(v, [0, 0, 0]), uv: uv?.getElement(v, [0, 0]), material };
      }));
    }
  }
  return out;
}

/** A vector turned `turns` counter-clockwise quarter turns about +Y (east +X to north -Z). */
function turn([x, y, z]: number[], turns: number) {
  let v = [x!, y!, z!];
  for (let i = 0; i < turns; i++) v = [v[2]!, v[1]!, -v[0]!];
  return v;
}
const r4 = (v: number) => { const r = Math.round(v * 1e4) / 1e4; return r === 0 ? 0 : r; };
const wrap = (u: number) => r4(((u % 1) + 1) % 1) % 1;

/** A piece's corners on the plane of its `direction` port at quarter turn 0. */
function onPort(triangles: Corner[][], direction: string, cell: number) {
  const [dx, dz] = OUT[direction]!;
  return triangles.flat().filter((c) => Math.abs(c.p[0]! * dx + c.p[2]! * dz - cell / 2) < 1e-5);
}

/**
 * Check one style's five pieces against its port `section`, (across, up) pairs, and every joint of each piece and turn
 * with each facing neighbour and turn: the same points with the same material, shading normals and texture coordinates
 * (modulo the 1 m tile). Returns how many joints it checked: 576.
 */
export function checkFencePorts({ label, pieces, cell, sink = 0, section }: {
  label: string; pieces: Record<FenceWallPiece, Corner[][]>; cell: number; sink?: number; section: readonly (readonly [number, number])[];
}): number {
  for (const piece of FENCE_WALL_PIECES) {
    const triangles = pieces[piece];
    for (const c of triangles.flat()) {
      assert.ok(Math.abs(c.p[0]!) <= cell / 2 + 1e-5 && Math.abs(c.p[2]!) <= cell / 2 + 1e-5, `${label} ${piece} leaves its cell at ${c.p}`);
      assert.ok(c.p[1]! >= -sink - 1e-5, `${label} ${piece} reaches below its footing`);
    }
    for (const direction of [E, N, W, S]) {
      const [dx, dz] = OUT[direction]!;
      const flat = triangles.filter((t) => t.every((c) => Math.abs(c.p[0]! * dx + c.p[2]! * dz - cell / 2) < 1e-5));
      assert.equal(flat.length, 0, `${label} ${piece} has a face on its ${direction} edge`);
      const points = new Set(onPort(triangles, direction, cell).map((c) => c.p.map(r4).join(",")));
      // across = up x outward: (dz, 0, -dx).
      const want = PORT_TABLE[piece][0]!.includes(direction)
        ? new Set(section.map(([w, y]) => [(dx * cell) / 2 + dz * w, y, (dz * cell) / 2 - dx * w].map(r4).join(","))) : new Set<string>();
      assert.deepEqual(points, want, `${label} ${piece}'s ${direction} edge`);
    }
  }
  // Every joint the grid allows: A at the origin turned ta, B beside it turned tb, facing ports.
  let joints = 0;
  for (const a of FENCE_WALL_PIECES) for (let ta = 0; ta < 4; ta++) for (const direction of PORT_TABLE[a][ta]!) {
    const local = [E, N, W, S][([E, N, W, S].indexOf(direction) + 4 - ta) % 4]!;
    const aSide = onPort(pieces[a], local, cell).map((c) => ({ ...c, p: turn(c.p, ta), n: turn(c.n, ta) }));
    for (const b of FENCE_WALL_PIECES) for (let tb = 0; tb < 4; tb++) {
      if (!PORT_TABLE[b][tb]!.includes(BACK[direction]!)) continue;
      const bLocal = [E, N, W, S][([E, N, W, S].indexOf(BACK[direction]!) + 4 - tb) % 4]!;
      const [ox, oz] = OUT[direction]!;
      const bSide = onPort(pieces[b], bLocal, cell).map((c) => {
        const p = turn(c.p, tb);
        return { ...c, p: [p[0]! + ox * cell, p[1]!, p[2]! + oz * cell], n: turn(c.n, tb) };
      });
      const signature = (side: Corner[]) => {
        const by = new Map<string, string[]>();
        for (const c of side) {
          const key = c.p.map(r4).join(",");
          by.set(key, [...(by.get(key) ?? []), `${c.material}|${c.n.map((v) => Math.round(v * 100) / 100 + 0).join(",")}|${c.uv ? c.uv.map(wrap).join(",") : ""}`]);
        }
        return [...by.entries()].map(([key, list]) => `${key}:${[...new Set(list)].sort().join(";")}`).sort();
      };
      assert.deepEqual(signature(bSide), signature(aSide), `${label}: ${a} turned ${ta} meets ${b} turned ${tb} to its ${direction}`);
      joints++;
    }
  }
  return joints;
}
