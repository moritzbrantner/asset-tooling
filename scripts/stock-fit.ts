// Rank alternatives cheaply before the independent Cycles silhouette measurement.
// Positions are local to the single, identity-transform mesh exported by finish-stock.
import { getBounds, type Document } from "@gltf-transform/core";
import { LOD_SILHOUETTE } from "../src/kit-lod-policy.ts";

export function coverageScore(reference: Document) {
  const { min, max } = getBounds(reference.getRoot().listScenes()[0]!);
  const size = 160;
  const scale = size / Math.hypot(...max.map((v, i) => v - min[i]!));
  const mid = min.map((v, i) => (v + max[i]!) / 2);
  // Include reverse and steep angles so a missing back or an open top also costs coverage.
  const views = [...LOD_SILHOUETTE.views, [235, -30], [310, 65]];
  function masks(doc: Document) {
    return views.map((view) => {
      const yaw = (view[0]! * Math.PI) / 180,
        pitch = (view[1]! * Math.PI) / 180;
      const cs = Math.cos(yaw),
        sn = Math.sin(yaw),
        cp = Math.cos(pitch),
        sp = Math.sin(pitch);
      const mask = new Uint8Array(size * size);
      for (const mesh of doc.getRoot().listMeshes())
        for (const primitive of mesh.listPrimitives()) {
          const points = primitive.getAttribute("POSITION")!;
          const indices = primitive.getIndices()!;
          const both = primitive.getMaterial()?.getDoubleSided();
          const u = [],
            v = [];
          for (let i = 0; i < points.getCount(); i++) {
            const [a, b, c] = points.getElement(i, [0, 0, 0]);
            const x = a! - mid[0]!,
              y = mid[2]! - c!,
              z = b! - mid[1]!;
            u.push(size / 2 + scale * (cs * y - sn * x));
            v.push(size / 2 + scale * (cp * z - sp * (cs * x + sn * y)));
          }
          for (let i = 0; i < indices.getCount(); i += 3) {
            const a = indices.getScalar(i),
              b = indices.getScalar(i + 1),
              c = indices.getScalar(i + 2);
            const ax = u[a]!,
              ay = v[a]!,
              bx = u[b]!,
              by = v[b]!,
              cx = u[c]!,
              cy = v[c]!;
            const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
            if (!area || (!both && area < 0)) continue;
            const sign = Math.sign(area);
            const right = Math.min(size, Math.max(ax, bx, cx)),
              top = Math.min(size, Math.max(ay, by, cy));
            const left = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
            for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy))); y < top; y++)
              for (let x = left; x < right; x++) {
                const dx = x + 0.5 - ax,
                  dy = y + 0.5 - ay;
                const p = sign * ((bx - ax) * dy - (by - ay) * dx),
                  q = sign * ((cy - ay) * dx - (cx - ax) * dy);
                if (p >= 0 && q >= 0 && p + q <= Math.abs(area)) mask[y * size + x] = 1;
              }
          }
        }
      return mask;
    });
  }
  const expected = masks(reference);
  return (candidate: Document) =>
    Math.min(
      ...masks(candidate).map((mask, i) => {
        const source = expected[i]!;
        let intersection = 0,
          union = 0;
        for (let k = 0; k < mask.length; k++) {
          union += mask[k]! | source[k]!;
          intersection += mask[k]! & source[k]!;
        }
        return union ? intersection / union : 1;
      }),
    );
}

// Front-facing architectural inserts retain the full visible face of every trim,
// pane and fastener. Spend the remaining budget on the largest return faces.
export function facadeFaces(doc: Document, budget: number) {
  const mesh = doc.getRoot().listMeshes()[0]!;
  if (doc.getRoot().listMeshes().length !== 1) throw new Error("Expected one facade mesh");
  const { min, max } = getBounds(doc.getRoot().listScenes()[0]!);
  const parts = mesh.listPrimitives();
  const triangles = [];
  for (const [slot, p] of parts.entries()) {
    const indices = p.getIndices()!;
    const positions = p.getAttribute("POSITION")!;
    for (let i = 0; i < indices.getCount(); i += 3) {
      const corners = [0, 1, 2].map((j) => indices.getScalar(i + j));
      const [a, b, c] = corners.map((j) => positions.getElement(j, [0, 0, 0]));
      const x = b![0]! - a![0]!,
        y = b![1]! - a![1]!,
        z = b![2]! - a![2]!;
      const u = c![0]! - a![0]!,
        v = c![1]! - a![1]!,
        w = c![2]! - a![2]!;
      const normalZ = x * v - y * u;
      const area = Math.hypot(y * w - z * v, z * u - x * w, normalZ);
      const outer = [0, 1].some((axis) =>
        [min[axis], max[axis]].some((edge) => [a, b, c].every((point) => Math.abs(point![axis]! - edge!) < 1e-6)),
      );
      triangles.push({ slot, corners, area, outer, front: normalZ > area * 0.99 });
    }
  }
  if (triangles.filter((t) => t.front).length > budget) throw new Error("Facade detail exceeds budget");
  triangles.sort((a, b) => Number(b.front) - Number(a.front) || Number(b.outer) - Number(a.outer) || b.area - a.area);
  const kept = triangles.slice(0, budget);
  for (const [slot, p] of parts.entries()) {
    const indices = kept.filter((t) => t.slot === slot).flatMap((t) => t.corners);
    if (!indices.length) throw new Error("Missing facade finish");
    p.getIndices()!.setArray(new Uint32Array(indices));
  }
}
