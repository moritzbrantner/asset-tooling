// Plain shapes as delivered models, for the convex pieces' tests.
import { Document } from "@gltf-transform/core";

type V = [number, number, number];
export type Faces = V[][];

/** A box about `middle`, its faces outwards. */
export function box([x, y, z]: V, [w, h, d]: V): Faces {
  const at = (i: number): V => [x + (i & 1 ? w : -w) / 2, y + (i & 2 ? h : -h) / 2, z + (i & 4 ? d : -d) / 2];
  // The foot's two triangles last.
  return [[4, 5, 7, 6], [1, 0, 2, 3], [5, 1, 3, 7], [0, 4, 6, 2], [6, 7, 3, 2], [0, 1, 5, 4]].flatMap(([a, b, c, e]) => [[at(a!), at(b!), at(c!)], [at(a!), at(c!), at(e!)]]);
}

/** The same without its foot, as a rock is cut below the ground. */
export const open = (middle: V, size: V): Faces => box(middle, size).slice(0, 10);

/** A pipe along X, open through its length: `sides` round, from `inner` to `outer` radius, its axis at `height`. */
export function pipe(length: number, inner: number, outer: number, height: number, sides = 24): Faces {
  const at = (end: number, radius: number, k: number): V => [end * length / 2, height + Math.cos(2 * Math.PI * k / sides) * radius, Math.sin(2 * Math.PI * k / sides) * radius];
  const quad = (a: V, b: V, c: V, d: V): Faces => [[a, b, c], [a, c, d]];
  return Array.from({ length: sides }, (_, k) => [
    ...quad(at(-1, outer, k), at(-1, outer, k + 1), at(1, outer, k + 1), at(1, outer, k)),
    ...quad(at(-1, inner, k + 1), at(-1, inner, k), at(1, inner, k), at(1, inner, k + 1)),
    ...quad(at(1, outer, k), at(1, outer, k + 1), at(1, inner, k + 1), at(1, inner, k)),
    ...quad(at(-1, inner, k), at(-1, inner, k + 1), at(-1, outer, k + 1), at(-1, outer, k)),
  ]).flat();
}

/** A model of these faces, every corner its own vertex as glTF splits them. */
export function model(...parts: Faces[]): Document {
  const document = new Document(), buffer = document.createBuffer(), triangles = parts.flat();
  const positions = document.createAccessor().setType("VEC3").setBuffer(buffer).setArray(new Float32Array(triangles.flat(2)));
  const indices = document.createAccessor().setType("SCALAR").setBuffer(buffer).setArray(new Uint32Array(triangles.length * 3).map((_, i) => i));
  const primitive = document.createPrimitive().setAttribute("POSITION", positions).setIndices(indices).setMaterial(document.createMaterial("rock"));
  document.createScene().addChild(document.createNode().setMesh(document.createMesh().addPrimitive(primitive)));
  return document;
}
