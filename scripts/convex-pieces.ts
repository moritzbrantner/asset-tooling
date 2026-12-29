// A rock's or a fallen log's `collisionPieces` (docs/kit-standard.md#collision): convex solids fitted to the model as it is
// drawn, cut by CoACD (src/coacd.ts) in adapters/blender/convex_pieces.py. Trees have their own chain along the wood
// (tree-collision.ts): their crowns are cards, and only the axes say what is a limb.
import path from "node:path";
import type { Document } from "@gltf-transform/core";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { runBlenderRecipe } from "../src/blender-recipe-run.js";
import { canonicalJson } from "../src/canonical.js";
import { COACD_SOURCE, readCoacdWheel } from "../src/coacd.js";
import { sha256Bytes } from "../src/hash.js";
import type { CollisionPieces } from "./tree-collision.ts";

type Vec3 = [number, number, number];
export type ClosedMesh = { vertices: number[][]; triangles: number[][] };

/** How a kit's pieces are cut. */
export type ConvexCut = {
  /** CoACD's concavity (metres): the pieces stray from the model by about a quarter of it, both ways. */
  threshold: number;
  /** Rods thinner than this all along (metres) are left out: a body walks through a twig instead of catching on it. */
  thin?: number;
};
/** How far of the way back to the model an open face goes, and at most how far (metres). */
const SHARE = 0.5, MOST = 0.06;
/** A loose stone is solid when it stands this far above the ground (metres); a lower one is rubble a foot goes over. */
const STANDS = 0.1;

/** The descriptor's own note on the field. */
export const CONVEX_PIECES_RULE = "A solid piece also carries `collisionPieces`: `vertices` in the piece's frame and `pieces`, lists of indices into them. "
  + "Each piece is the convex hull of its vertices, a solid, fitted to the full-detail model within a few centimetres both ways, its loose stones included. "
  + "Use them where a body can touch the piece, and `collisionMesh` where one shape has to do.";

/** The model's triangles by the surface they belong to, corners at one place joined, the largest surface first. */
export function surfaces(document: Document): ClosedMesh[] {
  const names = new Map<string, number>(), vertices: Vec3[] = [], triangles: [number, number, number][] = [], parent: number[] = [];
  const root = (i: number) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i; };
  for (const primitive of document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())) {
    const indices = primitive.getIndices()!, positions = primitive.getAttribute("POSITION")!;
    for (let i = 0; i < indices.getCount(); i += 3) {
      const [a, b, c] = [0, 1, 2].map((j) => {
        const at = positions.getElement<Vec3>(indices.getScalar(i + j), [0, 0, 0]), key = at.map((v) => Math.round(v * 1e4)).join();
        let known = names.get(key);
        if (known === undefined) { names.set(key, known = parent.length); parent.push(known); vertices.push(at); }
        return known;
      }) as [number, number, number];
      if (a === b || b === c || c === a) continue;
      parent[root(b)] = root(a);
      parent[root(c)] = root(a);
      triangles.push([a, b, c]);
    }
  }
  const parts = new Map<number, { vertices: Vec3[]; triangles: number[][]; own: Map<number, number>; area: number }>();
  for (const triangle of triangles) {
    const at = root(triangle[0]);
    let part = parts.get(at);
    if (!part) parts.set(at, part = { vertices: [], triangles: [], own: new Map(), area: 0 });
    part.triangles.push(triangle.map((v) => {
      let own = part.own.get(v);
      if (own === undefined) part.own.set(v, own = part.vertices.push(vertices[v]!) - 1);
      return own;
    }));
    const [p, q, r] = triangle.map((v) => vertices[v]!) as [Vec3, Vec3, Vec3];
    const [u, v] = [q.map((x, k) => x - p[k]!), r.map((x, k) => x - p[k]!)] as [Vec3, Vec3];
    part.area += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
  }
  return [...parts.values()].sort((a, b) => b.area - a.area).map(({ vertices, triangles }) => ({ vertices, triangles }));
}

/** A surface with each of its open rims closed by a fan about the rim's middle, as a rock's cut foot is. */
export function closed({ vertices, triangles }: ClosedMesh): ClosedMesh {
  const edges = new Set(triangles.flatMap(([a, b, c]) => [`${a}>${b}`, `${b}>${c}`, `${c}>${a}`]));
  const next = new Map<number, number>();
  // A rim runs against its triangles' edges.
  for (const edge of edges) {
    const [a, b] = edge.split(">").map(Number) as [number, number];
    if (!edges.has(`${b}>${a}`)) next.set(b, a);
  }
  const out = { vertices: [...vertices], triangles: [...triangles] };
  while (next.size) {
    const rim: number[] = [];
    for (let at: number | undefined = next.keys().next().value; at !== undefined && next.has(at);) {
      rim.push(at);
      const to: number = next.get(at)!;
      next.delete(at);
      at = to;
    }
    const middle = out.vertices.push([0, 1, 2].map((k) => rim.reduce((sum, v) => sum + vertices[v]![k]!, 0) / rim.length)) - 1;
    rim.forEach((v, i) => out.triangles.push([v, rim[(i + 1) % rim.length]!, middle]));
  }
  return out;
}

/** What the recipe cuts: the model's main surface closed, the loose stones that stand up, and `cores` that fill a hollow. */
export function convexModel(document: Document, cores: readonly ClosedMesh[] = []) {
  const [main, ...loose] = surfaces(document);
  if (!main) throw new Error("The model has no surface");
  const drawn: ClosedMesh = { vertices: [], triangles: [] };
  for (const part of [main, ...loose]) {
    const first = drawn.vertices.length;
    drawn.vertices.push(...part.vertices);
    drawn.triangles.push(...part.triangles.map((t) => t.map((v) => v + first)));
  }
  return {
    solids: [closed(main)],
    stones: loose.map(({ vertices }) => vertices).filter((points) => Math.max(...points.map((p) => p[1]!)) > STANDS),
    cores: cores.map(({ vertices, triangles }) => ({ vertices, triangles })),
    drawn,
  };
}

/** Which tool cut the pieces, for a kit's lineage. */
export async function convexLineage() {
  const { sha256 } = await readBlenderRecipeSource("convex_pieces.py");
  return { script: "adapters/blender/convex_pieces.py", sha256, coacd: COACD_SOURCE };
}

/** The convex pieces of `document`, a model at full detail; `workspace` keeps the run and its GLB of the pieces. */
export async function convexPieces(root: string, { workspace, key, document, cores, cut }: {
  workspace: string; key: string; document: Document; cores?: readonly ClosedMesh[]; cut: ConvexCut;
}): Promise<CollisionPieces> {
  const [source, wheel] = await Promise.all([readBlenderRecipeSource("convex_pieces.py"), readCoacdWheel()]);
  const model = new TextEncoder().encode(`${canonicalJson(convexModel(document, cores))}\n`);
  const { observations } = await runBlenderRecipe(root, {
    workspace: path.resolve(workspace), kind: "collision-mesh",
    files: { "convex_pieces.py": source.bytes, "coacd.whl": wheel, "model.json": model },
    spec: blenderScriptSpec({
      assetId: `${key}.collision`, blenderVersion: source.blenderVersion, output: "pieces.glb",
      inputs: {
        script: { path: "convex_pieces.py", sha256: source.sha256 }, coacd: { path: "coacd.whl", sha256: COACD_SOURCE.sha256 },
        model: { path: "model.json", sha256: sha256Bytes(model) },
      },
      arguments: { schemaVersion: 1, threshold: cut.threshold, share: SHARE, most: MOST, thin: cut.thin ?? 0 },
    }),
  });
  return observations.collisionPieces as CollisionPieces;
}
