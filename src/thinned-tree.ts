// A coarser level of a tree of leaf cards, for games that see whole woods from above (docs/siege-field.md): fewer cards,
// each larger about its own middle so that the crown stays as full, over simplified wood. Unlike a hull it keeps the
// crown's ragged outline and its colours.
import type { Accessor, Document, Primitive } from "@gltf-transform/core";
import { prune, weldPrimitive } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";

/** The parts of a primitive that hang together, each as the numbers of its triangles. */
function parts(primitive: Primitive): number[][] {
  const position = primitive.getAttribute("POSITION")!, indices = primitive.getIndices()!;
  const parent = Array.from({ length: position.getCount() }, (_, i) => i);
  const root = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i; };
  const at = new Map<string, number>();
  for (let i = 0; i < parent.length; i += 1) {
    const key = position.getElement(i, []).map((value) => value.toFixed(4)).join();
    const first = at.get(key);
    if (first === undefined) at.set(key, i); else parent[root(i)] = root(first);
  }
  const found = new Map<number, number[]>();
  for (let i = 0; i < indices.getCount(); i += 3) {
    const [a, b, c] = [0, 1, 2].map((corner) => root(indices.getScalar(i + corner))) as [number, number, number];
    parent[b] = a;
    parent[root(c)] = a;
  }
  for (let i = 0; i < indices.getCount(); i += 3) {
    const key = root(indices.getScalar(i));
    if (!found.has(key)) found.set(key, []);
    found.get(key)!.push(i / 3);
  }
  return [...found.values()];
}

/** Keeps `share` of a primitive's cards, spread evenly over the crown, and enlarges them to cover as much. */
function thinCards(primitive: Primitive, share: number) {
  const cards = parts(primitive), position = primitive.getAttribute("POSITION")!.clone(), indices = primitive.getIndices()!;
  // The golden ratio's steps take every part of the crown alike, however the cards are ordered.
  const kept = cards.filter((_, i) => (i * 0.618_034) % 1 < share), grow = 0.96 / Math.sqrt(share);
  const order: number[] = [];
  const whole = [0, 1, 2].map((axis) => { let sum = 0; for (let i = 0; i < position.getCount(); i += 1) sum += position.getElement(i, [])[axis]!; return sum / position.getCount(); });
  // Grown cards would stand off the crown's edge: they move in by as much.
  const pull = 0.06 * (grow - 1);
  for (const card of kept) {
    const corners = [...new Set(card.flatMap((triangle) => [0, 1, 2].map((corner) => indices.getScalar(triangle * 3 + corner))))];
    const middle = [0, 1, 2].map((axis) => corners.reduce((sum, corner) => sum + position.getElement(corner, [])[axis]!, 0) / corners.length);
    for (const corner of corners) position.setElement(corner, position.getElement(corner, []).map((value, axis) => middle[axis]! + (whole[axis]! - middle[axis]!) * pull + (value - middle[axis]!) * grow));
    for (const triangle of card) for (const corner of [0, 1, 2]) order.push(indices.getScalar(triangle * 3 + corner));
  }
  primitive.setAttribute("POSITION", position);
  indices.setArray(new Uint32Array(order));
}

/** Drops the vertices no triangle uses. */
function compacted(document: Document, primitive: Primitive) {
  const indices = primitive.getIndices()!, order = [...new Set(Array.from(indices.getArray()!))], place = new Map(order.map((old, i) => [old, i]));
  indices.setArray(new Uint16Array(Array.from(indices.getArray()!, (old) => place.get(old)!)));
  for (const semantic of primitive.listSemantics()) {
    const old = primitive.getAttribute(semantic)!, size = old.getElementSize(), from = old.getArray()!;
    const to = new (from.constructor as new (length: number) => typeof from)(order.length * size);
    order.forEach((vertex, i) => { for (let k = 0; k < size; k += 1) to[i * size + k] = from[vertex * size + k]!; });
    const fresh: Accessor = document.createAccessor().setType(old.getType()).setNormalized(old.getNormalized()).setArray(to);
    primitive.setAttribute(semantic, fresh);
  }
}

/** Thins `document`, a tree of wood and cut-out cards, in place: `cards` of its cards and `wood` of its wood's triangles stay, or no wood at all. */
export async function thinTree(document: Document, { cards, wood }: { cards: number; wood: number }): Promise<void> {
  await MeshoptSimplifier.ready;
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const indices = primitive.getIndices()!;
    primitive.setIndices(indices.clone());
    if (primitive.getMaterial()?.getAlphaMode() === "MASK") thinCards(primitive, cards);
    else {
      if (wood === 0) { mesh.removePrimitive(primitive); continue; }
      weldPrimitive(primitive);
      const from = primitive.getAttribute("POSITION")!, positions = new Float32Array(from.getArray()!), all = new Uint32Array(primitive.getIndices()!.getArray()!);
      const target = Math.max(12, Math.floor((all.length / 3) * wood)) * 3;
      let [order] = MeshoptSimplifier.simplify(all, positions, 3, target, 1, ["Prune", "Permissive"]);
      // Loose bits of wood would all be pruned.
      if (order.length === 0) [order] = MeshoptSimplifier.simplify(all, positions, 3, target, 1);
      if (order.length === 0) { mesh.removePrimitive(primitive); continue; }
      primitive.getIndices()!.setArray(new Uint32Array(order));
    }
    compacted(document, primitive);
  }
  await document.transform(prune());
}
