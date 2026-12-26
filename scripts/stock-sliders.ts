import type { Document, Primitive } from "@gltf-transform/core";
import type { Placement } from "./stock-library.ts";

type Box = { min:number[]; max:number[] };
type Motion = Box & { kind:"door" | "shutter"; level:number; travel:number[]; closed:boolean; contact?:string };
type Contact = { role:string; boxes?:Box[] };
const within = (pos:number[], box:Box) => pos.every((p,i) => p >= box.min[i]!-.0001 && p <= box.max[i]!+.0001);

export function islands(p: Primitive) {
  const positions = p.getAttribute("POSITION")!, indices = p.getIndices()!.getArray()!;
  // Normals and UVs split the vertices of each solid along its edges.
  // Reconnect those seams by exact position while classifying islands.
  const parent = new Map<number,number>();
  const corners = new Map<string,number>();
  function root(index:number):number {
    const previous = parent.get(index);
    if (previous===undefined) return index;
    const id = root(previous);
    parent.set(index,id);
    return id;
  }
  function connect(a:number,b:number) {
    const u=root(a),v=root(b);
    if (u!==v) parent.set(Math.max(u,v),Math.min(u,v));
  }
  for (let i=0;i<indices.length;i++) {
    const index = indices[i]!;
    const point = positions.getElement(index,[]).join(",");
    if (!corners.has(point)) corners.set(point,index);
    connect(index,corners.get(point)!);
    connect(index,indices[i-i%3]!);
  }
  const groups = new Map<number, { vertices: Set<number>; bounds: Box; count: number }>();
  for (const index of indices) {
    const id = root(index);
    if (!groups.has(id)) groups.set(id, {vertices:new Set(),bounds:{min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]},count:0});
    const group = groups.get(id)!;
    group.count++;
    if (group.vertices.has(index)) continue;
    group.vertices.add(index);
    const pos = positions.getElement(index,[]);
    for (let i=0;i<3;i++) {
      group.bounds.min[i] = Math.min(group.bounds.min[i]!,pos[i]!);
      group.bounds.max[i] = Math.max(group.bounds.max[i]!,pos[i]!);
    }
  }
  return [...groups.values()];
}

// Identify rigid islands in the full mesh once. Reject a partial face, a shared
// corner or any extra piece inside the moving volume. Never move a wall vertex
// merely because it lies on a panel's bounds.
export function sliderBindings(document:Document, options:Placement, contacts:Contact[]) {
  if (!options.wing || !options.floors) return [];
  const [x,z] = options.scale ?? [1,1];
  const motions:Motion[] = [];
  const boxes = contacts.find(c=>c.role==="collision")?.boxes;
  for (let level=0;level<options.floors;level++) {
    const y = level*3;
    const panel = boxes?.find(b=>"id" in b && String(b.id).startsWith("sliding-panel-") && Math.abs(b.min[1]!-y-.015)<.002);
    if (!panel || !("id" in panel)) throw new Error("Missing door panel on floor " + level);
    motions.push({ kind:"door", level, min:panel.min, max:panel.max, travel:[0,0,1.232*z], closed:false, contact:String(panel.id) });
    const closed = options.condition === "abandoned", center = closed ? 4 : 5.224;
    motions.push({ kind:"shutter", level, min:[(center-.59)*x,y+.431,2.377*z], max:[(center+.59)*x,y+2.251,2.474*z],
      travel:[(closed ? 1 : -1)*1.224*x,0,0], closed });
  }
  const meshes = document.getRoot().listMeshes();
  if (meshes.length !== 1) throw new Error("Expected one stock mesh");
  const pieces = meshes[0]!.listPrimitives().map(islands);
  return motions.map(motion=>{
    let triangles=0;
    const groups = [];
    for (const [primitive,p] of pieces.entries()) {
      const moving = new Set<number>();
      for (const {vertices,bounds,count} of p) {
        if (!within(bounds.min,motion) || !within(bounds.max,motion)) continue;
        triangles += count / 3;
        for (const index of vertices) moving.add(index);
      }
      if (moving.size) groups.push({primitive, vertices:[...moving]});
    }
    const expected = motion.kind === "door" ? 48 : 36;
    if (triangles !== expected) throw new Error(motion.kind + " on floor " + motion.level + " has " + triangles + " triangles");
    return {...motion,groups};
  });
}
