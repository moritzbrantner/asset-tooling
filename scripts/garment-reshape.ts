// Owner review edits on a cut Quaternius garment mesh (asset-tooling#913): drop whole loose parts, drop the faces of
// some zones from a part and close the holes they leave, or scale a part about its base. A loose part is a set of
// faces joined by shared positions (the cut meshes are split at UV seams and by zone, so indices alone fall apart).
// Boxes and the base are in the mesh's rest space (glTF axes, metres: +Y up, +Z the figure's front). The edits change
// only index arrays and the selected vertices' positions, normals and morph position deltas; skin weights, UVs and
// the vertex layout stay, so the cut garment keeps its rig, joints and attach nodes.
import type { Accessor, Document, Primitive } from "@gltf-transform/core";

type Vec3 = readonly [number, number, number];
/** A box in rest space; a part is inside when all its positions are. */
export type ReshapeBox = { readonly min: Vec3; readonly max: Vec3 };
export type GarmentReshape =
  | { readonly op: "drop-parts"; readonly within: ReshapeBox; readonly note: string }
  | { readonly op: "drop-zones"; readonly within: ReshapeBox; readonly zones: readonly string[]; readonly note: string }
  | { readonly op: "scale-parts"; readonly within: ReshapeBox; readonly scale: Vec3; readonly note: string };

const QUANTUM = 1e5; // positions within 10 µm are one point
type Corner = { primitive: Primitive; triangle: number };

function looseParts(primitives: Primitive[]) {
  const ids = new Map<string, number>();
  const parent: number[] = [];
  const find = (a: number): number => { while (parent[a] !== a) { parent[a] = parent[parent[a]!]!; a = parent[a]!; } return a; };
  const point = (position: Accessor, vertex: number, scratch: number[]) => {
    position.getElement(vertex, scratch);
    const key = scratch.map((value) => Math.round(value * QUANTUM)).join(",");
    let id = ids.get(key);
    if (id === undefined) { id = parent.length; ids.set(key, id); parent.push(id); }
    return id;
  };
  const triangles: (Corner & { points: [number, number, number] })[] = [];
  const scratch: number[] = [];
  for (const primitive of primitives) {
    const position = primitive.getAttribute("POSITION")!, indices = primitive.getIndices()!.getArray()!;
    for (let t = 0; t < indices.length; t += 3) {
      const points = [0, 1, 2].map((k) => point(position, indices[t + k]!, scratch)) as [number, number, number];
      parent[find(points[1])] = find(points[0]); parent[find(points[2])] = find(points[0]);
      triangles.push({ primitive, triangle: t / 3, points });
    }
  }
  const positions = new Map<number, number[]>();
  for (const [key, id] of ids) positions.set(id, key.split(",").map((value) => Number(value) / QUANTUM));
  const parts = new Map<number, { triangles: typeof triangles; points: Set<number> }>();
  for (const triangle of triangles) {
    const root = find(triangle.points[0]);
    let part = parts.get(root);
    if (!part) parts.set(root, part = { triangles: [], points: new Set() });
    part.triangles.push(triangle);
    for (const p of triangle.points) part.points.add(p);
  }
  return { parts: [...parts.values()], positions };
}

const inside = (box: ReshapeBox, p: number[]) => [0, 1, 2].every((axis) => p[axis]! >= box.min[axis]! && p[axis]! <= box.max[axis]!);

/** Rewrites a primitive's index array without the given triangles and with the extra ones. */
function rewriteIndices(primitive: Primitive, drop: Set<number>, extra: number[] = []) {
  const indices = primitive.getIndices()!, list = indices.getArray()!;
  const kept: number[] = [];
  for (let t = 0; t < list.length; t += 3) if (!drop.has(t / 3)) kept.push(list[t]!, list[t + 1]!, list[t + 2]!);
  kept.push(...extra);
  const Type = list.constructor as Uint16ArrayConstructor | Uint32ArrayConstructor;
  indices.setArray(new Type(kept));
}

/**
 * Applies the edits in order to every primitive of the document's meshes and returns, per edit, how many loose parts
 * it took and how many triangles it removed or added. Fails when an edit selects no part, so a source change cannot
 * silently skip an owner's edit.
 */
export function reshapeGarment(document: Document, edits: readonly GarmentReshape[]) {
  const report: { op: string; note: string; parts: number; removed: number; added: number; moved: number }[] = [];
  for (const edit of edits) {
    const primitives = document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives());
    const { parts, positions } = looseParts(primitives);
    const selected = parts.filter((part) => [...part.points].every((p) => inside(edit.within, positions.get(p)!)));
    if (!selected.length) throw new Error(`garment reshape ${edit.op} (${edit.note}): no loose part inside the box`);
    const row = { op: edit.op, note: edit.note, parts: selected.length, removed: 0, added: 0, moved: 0 };
    if (edit.op === "drop-parts" || edit.op === "drop-zones") {
      const zoneOf = (primitive: Primitive) => primitive.getMaterial()?.getName() ?? "";
      const drops = new Map<Primitive, Set<number>>(), extras = new Map<Primitive, number[]>();
      for (const part of selected) {
        const dropped = part.triangles.filter(({ primitive }) => edit.op === "drop-parts" || edit.zones.includes(zoneOf(primitive)));
        if (!dropped.length) throw new Error(`garment reshape ${edit.op} (${edit.note}): a selected part has none of ${edit.op === "drop-zones" ? edit.zones.join(", ") : "its faces"}`);
        for (const { primitive, triangle } of dropped) {
          if (!drops.has(primitive)) drops.set(primitive, new Set());
          drops.get(primitive)!.add(triangle);
        }
        row.removed += dropped.length;
        if (edit.op === "drop-zones") for (const [primitive, triangles] of closeHoles(part.triangles, new Set(dropped))) {
          extras.set(primitive, [...(extras.get(primitive) ?? []), ...triangles]);
          row.added += triangles.length / 3;
        }
      }
      for (const primitive of new Set([...drops.keys(), ...extras.keys()])) rewriteIndices(primitive, drops.get(primitive) ?? new Set(), extras.get(primitive));
    } else {
      // Scale each part about its base: the middle of its box, at its lowest point. The cut primitives share one
      // vertex buffer, so each vertex moves once however many primitives draw it.
      const done = new Map<Accessor, Set<number>>();
      const once = (accessor: Accessor, vertex: number) => {
        const set = done.get(accessor) ?? new Set<number>();
        done.set(accessor, set);
        return !set.has(vertex) && Boolean(set.add(vertex));
      };
      for (const part of selected) {
        const points = [...part.points].map((p) => positions.get(p)!);
        const lo = [0, 1, 2].map((axis) => Math.min(...points.map((p) => p[axis]!))), hi = [0, 1, 2].map((axis) => Math.max(...points.map((p) => p[axis]!)));
        const pivot = [(lo[0]! + hi[0]!) / 2, lo[1]!, (lo[2]! + hi[2]!) / 2];
        const p: number[] = [], n: number[] = [];
        for (const { primitive, triangle } of part.triangles) {
          const list = primitive.getIndices()!.getArray()!, position = primitive.getAttribute("POSITION")!, normal = primitive.getAttribute("NORMAL");
          for (const k of [0, 1, 2]) {
            const vertex = list[triangle * 3 + k]!;
            if (!once(position, vertex)) continue;
            row.moved += 1;
            position.getElement(vertex, p);
            position.setElement(vertex, [0, 1, 2].map((axis) => pivot[axis]! + (p[axis]! - pivot[axis]!) * edit.scale[axis]!));
            if (normal && once(normal, vertex)) {
              normal.getElement(vertex, n);
              const scaled = [0, 1, 2].map((axis) => n[axis]! / edit.scale[axis]!), length = Math.hypot(...scaled) || 1;
              normal.setElement(vertex, scaled.map((value) => value / length));
            }
            // The shape keys' offsets scale with the part, so they shape the smaller part as they shaped the old one.
            for (const target of primitive.listTargets()) {
              const delta = target.getAttribute("POSITION");
              if (!delta || !once(delta, vertex)) continue;
              delta.getElement(vertex, p);
              delta.setElement(vertex, [0, 1, 2].map((axis) => p[axis]! * edit.scale[axis]!));
            }
          }
        }
      }
    }
    report.push(row);
  }
  return report;
}

/**
 * The holes that dropping some of a part's faces opens in the rest of it, closed by fans over their rims' own
 * vertices (so the patch takes their weights, UVs and morphs), each in the primitive of the face beside its first rim
 * edge. A rim edge is an edge one kept face uses that a dropped face used too; edges already open (hems) stay open.
 */
function closeHoles(triangles: (Corner & { points: [number, number, number] })[], dropped: Set<Corner & { points: [number, number, number] }>) {
  const uses = new Map<string, { kept: number; dropped: number }>();
  const edgeKey = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (const triangle of triangles) for (const k of [0, 1, 2]) {
    const key = edgeKey(triangle.points[k]!, triangle.points[(k + 1) % 3]!);
    const entry = uses.get(key) ?? { kept: 0, dropped: 0 };
    if (dropped.has(triangle)) entry.dropped += 1; else entry.kept += 1;
    uses.set(key, entry);
  }
  // The rim, walked against the kept faces' winding so the patch faces the same way: next[b] = a for a kept edge a→b.
  const next = new Map<number, { point: number; primitive: Primitive; vertex: number }>();
  const vertexOf = new Map<number, Map<Primitive, number>>();
  for (const triangle of triangles) {
    if (dropped.has(triangle)) continue;
    const list = triangle.primitive.getIndices()!.getArray()!;
    for (const k of [0, 1, 2]) {
      const point = triangle.points[k]!, vertex = list[triangle.triangle * 3 + k]!;
      if (!vertexOf.has(point)) vertexOf.set(point, new Map());
      if (!vertexOf.get(point)!.has(triangle.primitive)) vertexOf.get(point)!.set(triangle.primitive, vertex);
      const a = triangle.points[k]!, b = triangle.points[(k + 1) % 3]!;
      const use = uses.get(edgeKey(a, b))!;
      if (use.kept === 1 && use.dropped > 0) {
        if (next.has(b)) throw new Error("a hole's rim crosses itself");
        next.set(b, { point: a, primitive: triangle.primitive, vertex: list[triangle.triangle * 3 + (k + 1) % 3]! });
      }
    }
  }
  const fills = new Map<Primitive, number[]>();
  const seen = new Set<number>();
  for (const start of [...next.keys()].sort((a, b) => a - b)) {
    if (seen.has(start)) continue;
    const loop: number[] = [];
    for (let point: number | undefined = start; point !== undefined && !seen.has(point); point = next.get(point)?.point) { seen.add(point); loop.push(point); }
    if (loop.length < 3 || next.get(loop.at(-1)!)?.point !== start) throw new Error("a hole's rim does not close");
    const primitive = next.get(start)!.primitive;
    const vertex = (point: number) => {
      const own = vertexOf.get(point)?.get(primitive);
      if (own === undefined) throw new Error("a hole's rim spans primitives that do not share vertices");
      return own;
    };
    const list = fills.get(primitive) ?? [];
    for (let i = 1; i + 1 < loop.length; i += 1) list.push(vertex(loop[0]!), vertex(loop[i]!), vertex(loop[i + 1]!));
    fills.set(primitive, list);
  }
  return fills;
}
