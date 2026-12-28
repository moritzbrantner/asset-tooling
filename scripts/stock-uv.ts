import type { Document, Primitive } from "@gltf-transform/core";
import { prune, tangents, unweld, weld } from "@gltf-transform/functions";
import { generateTangents } from "mikktspace";

type Point = [number, number, number];
type UV = [number, number];

const delta = (a: Point, b: Point): Point => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];

// A simplification can join corners from different UV islands into a line.
// Reproject just that face at the material's median UV scale. Use its longest
// edge as the local x axis and keep the first surviving sample as the anchor.
function repairs(p: Primitive) {
  const pos = p.getAttribute("POSITION")!, tex = p.getAttribute("TEXCOORD_0");
  if (!tex || !p.getIndices() || p.getMode() !== 4) throw new Error("Expected textured indexed stock triangles");
  const index = p.getIndices()!.getArray()!;
  const scales: number[] = [];
  const missing = [];
  for (let i=0;i<index.length;i+=3) {
    const point = (corner: number) => pos.getElement(index[i+corner]!, [0,0,0] as Point);
    const uv = (corner: number) => tex.getElement(index[i+corner]!, [0,0] as UV);
    const [a,b,c] = [point(0),point(1),point(2)] as const;
    const [u,v,w] = [uv(0),uv(1),uv(2)] as const;
    const [x,y,z] = delta(b,a), [s,t,r] = delta(c,a);
    const area = Math.hypot(y*r-z*t,z*s-x*r,x*t-y*s);
    const mapped = Math.abs((v[0]-u[0])*(w[1]-u[1])-(v[1]-u[1])*(w[0]-u[0]));
    if (!Number.isFinite(mapped+area) || area<1e-12) throw new Error("Invalid stock triangle");
    if (mapped>0) {
      scales.push(Math.sqrt(mapped/area));
      continue;
    }
    const lengths = [Math.hypot(x,y,z), Math.hypot(...delta(c,b)), Math.hypot(s,t,r)];
    const length = Math.max(...lengths);
    const start = lengths.indexOf(length), end = (start+1)%3, last = (start+2)%3;
    const along = delta(point(end),point(start)), side = delta(point(last),point(start));
    const offset = (along[0]*side[0]+along[1]*side[1]+along[2]*side[2])/length;
    missing.push({ end:i+end, last:i+last, origin:uv(start), length, offset, rise:area/length });
  }
  scales.sort((a,b)=>a-b);
  return { missing, scale:scales[Math.floor(scales.length/2)] ?? 1 };
}

// A collapse can leave the U direction parallel to a retained corner normal.
// MikkTSpace then emits a zero tangent even for a face with nonzero UV area.
// Choose a perpendicular axis only at those corners and keep the UV handedness.
function repairZeroTangents(parts: Primitive[]) {
  let count = 0;
  for (const part of parts) {
    const tangents = part.getAttribute("TANGENT");
    if (!tangents) continue;
    const normals = part.getAttribute("NORMAL")!;
    const tangent: [number, number, number, number] = [0, 0, 0, 0];
    const normal: Point = [0, 0, 0];
    for (let i = 0; i < tangents.getCount(); i++) {
      const [x, y, z, sign] = tangents.getElement(i, tangent);
      if (x !== 0 || y !== 0 || z !== 0) continue;
      const [a, b, c] = normals.getElement(i, normal);
      const [u, v, w]: Point = Math.abs(a) > Math.abs(c) ? [-b, a, 0] : [0, -c, b];
      const length = Math.hypot(u, v, w);
      if (!Number.isFinite(length) || !length) throw new Error("Invalid stock normal");
      tangents.setElement(i, [u / length, v / length, w / length, sign]);
      count++;
    }
  }
  return count;
}

export async function repairStockUVs(doc: Document) {
  const parts = doc.getRoot().listMeshes().flatMap(mesh=>mesh.listPrimitives());
  const jobs = parts.map(primitive=>({ primitive, ...repairs(primitive) }));
  const count = jobs.reduce((n,job)=>n+job.missing.length,0);
  if (!count) return repairZeroTangents(parts);
  await doc.transform(unweld());
  for (const { primitive, missing, scale } of jobs) {
    const tex = primitive.getAttribute("TEXCOORD_0")!;
    for (const {end,last,origin:[u,v],length,offset,rise} of missing) {
      tex.setElement(end,[u+length*scale,v]);
      tex.setElement(last,[u+offset*scale,v+rise*scale]);
    }
  }
  await doc.transform(tangents({generateTangents,overwrite:true}),weld(),prune());
  if (parts.some(p=>repairs(p).missing.length)) throw new Error("Collapsed stock UV after projection");
  return count + repairZeroTangents(parts);
}
