// The generic human body (#846): the Universal Base Characters body in its underwear, less the head the Ranger's head
// subset keeps, split into one skinned node per body region, so a garment hides exactly the regions it covers.
import type { Accessor, Document, Node, Primitive } from "@gltf-transform/core";

/**
 * The regions, in node order, and the joints whose skin weight claims a triangle for them. A triangle belongs to the
 * region with the largest weight over its three vertices. `neck` is the strip the head subset leaves between head and
 * shoulders.
 */
export const BODY_REGIONS = [
  { id: "neck", joints: ["neck_01", "Head"] },
  { id: "torso", joints: ["spine_01", "spine_02", "spine_03", "clavicle_l", "clavicle_r"] },
  { id: "hips", joints: ["root", "pelvis"] },
  { id: "upperarms", joints: ["upperarm_l", "upperarm_r"] },
  { id: "forearms", joints: ["lowerarm_l", "lowerarm_r"] },
  { id: "hands", joints: ["hand_l", "hand_r"], fingers: true },
  { id: "thighs", joints: ["thigh_l", "thigh_r"] },
  { id: "shins", joints: ["calf_l", "calf_r"] },
  { id: "feet", joints: ["foot_l", "foot_r", "ball_l", "ball_r", "ball_leaf_l", "ball_leaf_r"] },
] as const;
export type BodyRegion = (typeof BODY_REGIONS)[number]["id"];
export const bodyRegionNode = (region: BodyRegion) => `body.${region}`;
const FINGERS = ["index", "middle", "ring", "pinky", "thumb"];

function regionOfJoint(name: string): number {
  if (FINGERS.some((finger) => name.startsWith(`${finger}_`))) return BODY_REGIONS.findIndex((region) => region.id === "hands");
  const index = BODY_REGIONS.findIndex((region) => (region.joints as readonly string[]).includes(name));
  if (index < 0) throw new Error(`joint '${name}' belongs to no body region`);
  return index;
}

type Mat4 = number[];
/** Column-major 4×4 product. */
function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Array(16).fill(0);
  for (let column = 0; column < 4; column += 1) for (let row = 0; row < 4; row += 1) {
    for (let k = 0; k < 4; k += 1) out[column * 4 + row] += a[k * 4 + row]! * b[column * 4 + k]!;
  }
  return out;
}
/** Inverse of a rigid column-major 4×4 (rotation and translation). */
function invertRigid(m: Mat4): Mat4 {
  const r = [m[0]!, m[1]!, m[2]!, m[4]!, m[5]!, m[6]!, m[8]!, m[9]!, m[10]!];
  const t = [m[12]!, m[13]!, m[14]!];
  return [r[0]!, r[3]!, r[6]!, 0, r[1]!, r[4]!, r[7]!, 0, r[2]!, r[5]!, r[8]!, 0,
    -(r[0]! * t[0]! + r[1]! * t[1]! + r[2]! * t[2]!), -(r[3]! * t[0]! + r[4]! * t[1]! + r[5]! * t[2]!), -(r[6]! * t[0]! + r[7]! * t[1]! + r[8]! * t[2]!), 1];
}

/**
 * Binds every skinned mesh of `document` to `rest`, the rest world matrices (column-major) of another rig's joints by
 * name, as the Ranger's outfit skeleton has them: each vertex, normal and tangent moves to where that rig poses it at
 * rest (the same skin weights blend the joints' rest differences), and the inverse bind matrices become that rig's.
 * After this the part rests exactly on that rig, so it skins there with no offset. Joints at the same rest change nothing.
 * Returns the largest vertex move in metres.
 */
export function bindToRest(document: Document, rest: ReadonlyMap<string, Mat4>): number {
  let largest = 0;
  const done = new Set<Accessor>();
  for (const node of document.getRoot().listNodes()) {
    const skin = node.getSkin(), mesh = node.getMesh();
    if (!skin || !mesh) continue;
    const binds = skin.getInverseBindMatrices();
    if (!binds) throw new Error(`${node.getName()}: its skin has no inverse bind matrices`);
    const joints = skin.listJoints();
    const change = joints.map((joint, index) => {
      const target = rest.get(joint.getName());
      if (!target) throw new Error(`${node.getName()}: the rig has no joint ${joint.getName()}`);
      return multiply(target, binds.getElement(index, []));
    });
    for (const primitive of mesh.listPrimitives()) {
      const positions = primitive.getAttribute("POSITION")!;
      if (done.has(positions)) continue;
      done.add(positions);
      const jointIndex = primitive.getAttribute("JOINTS_0")!, weightOf = primitive.getAttribute("WEIGHTS_0")!;
      const normals = primitive.getAttribute("NORMAL"), tangents = primitive.getAttribute("TANGENT");
      const v: number[] = [], j: number[] = [], w: number[] = [], n: number[] = [], t: number[] = [];
      for (let index = 0; index < positions.getCount(); index += 1) {
        positions.getElement(index, v); jointIndex.getElement(index, j); weightOf.getElement(index, w);
        const total = w[0]! + w[1]! + w[2]! + w[3]!;
        const blend = new Array(16).fill(0);
        for (let k = 0; k < 4; k += 1) if (w[k]) change[j[k]!]!.forEach((value, e) => { blend[e] += value * w[k]! / total; });
        const moved = [0, 1, 2].map((r) => blend[r]! * v[0]! + blend[4 + r]! * v[1]! + blend[8 + r]! * v[2]! + blend[12 + r]!);
        largest = Math.max(largest, Math.hypot(moved[0]! - v[0]!, moved[1]! - v[1]!, moved[2]! - v[2]!));
        positions.setElement(index, moved);
        const turn = (vector: number[]) => {
          const out = [0, 1, 2].map((r) => blend[r]! * vector[0]! + blend[4 + r]! * vector[1]! + blend[8 + r]! * vector[2]!);
          const length = Math.hypot(out[0]!, out[1]!, out[2]!) || 1;
          return out.map((value) => value / length);
        };
        if (normals) { normals.getElement(index, n); normals.setElement(index, turn(n)); }
        if (tangents) { tangents.getElement(index, t); tangents.setElement(index, [...turn(t), t[3]!]); }
      }
    }
    joints.forEach((joint, index) => binds.setElement(index, invertRigid(rest.get(joint.getName())!)));
  }
  return largest;
}

/** The accessor's elements at `vertices`, in that order, as a new accessor on the same buffer. */
function compact(document: Document, accessor: Accessor, vertices: Uint32Array) {
  const size = accessor.getElementSize(), source = accessor.getArray()!;
  const array = new (source.constructor as new (length: number) => typeof source)(vertices.length * size);
  vertices.forEach((vertex, index) => { for (let c = 0; c < size; c += 1) array[index * size + c] = source[vertex * size + c]!; });
  return document.createAccessor(accessor.getName()).setType(accessor.getType()).setArray(array).setNormalized(accessor.getNormalized())
    .setBuffer(accessor.getBuffer());
}

function regionPrimitive(document: Document, source: Primitive, triangles: number[]) {
  const referenced = [...new Set(triangles)].sort((a, b) => a - b);
  const remap = new Map(referenced.map((vertex, index) => [vertex, index]));
  const vertices = Uint32Array.from(referenced);
  const primitive = document.createPrimitive().setMode(source.getMode()).setMaterial(source.getMaterial());
  for (const semantic of source.listSemantics()) primitive.setAttribute(semantic, compact(document, source.getAttribute(semantic)!, vertices));
  for (const target of source.listTargets()) {
    const copy = document.createPrimitiveTarget(target.getName());
    for (const semantic of target.listSemantics()) copy.setAttribute(semantic, compact(document, target.getAttribute(semantic)!, vertices));
    primitive.addTarget(copy);
  }
  const IndexArray = vertices.length > 0xffff ? Uint32Array : Uint16Array;
  primitive.setIndices(document.createAccessor().setType("SCALAR").setArray(IndexArray.from(triangles, (vertex) => remap.get(vertex)!))
    .setBuffer(source.getAttribute("POSITION")!.getBuffer()));
  return primitive;
}

/**
 * Turns an imported UBC body document into the body's region part, in place: the `headMeshes` (eyes, brows) go, the
 * triangles the head subset keeps (every vertex weighted at least `minWeight` to `headJoints`) go, and every other
 * triangle of each skinned mesh moves to the `body.<region>` node of its region, on the same skin and material. Returns
 * the triangles per region.
 */
export function splitBodyRegions(document: Document, { headJoints, headMeshes, minWeight }: {
  headJoints: readonly string[]; headMeshes: readonly string[]; minWeight: number;
}): Record<string, number> {
  const root = document.getRoot();
  const meshNodes = root.listNodes().filter((node) => node.getMesh());
  const scene = root.getDefaultScene() ?? root.listScenes()[0]!;
  const regions = BODY_REGIONS.map((region) => ({ region, primitives: [] as Primitive[], skin: undefined as ReturnType<Node["getSkin"]> | undefined }));
  const counts: Record<string, number> = Object.fromEntries(BODY_REGIONS.map((region) => [region.id, 0]));
  for (const node of meshNodes) {
    const mesh = node.getMesh()!, skin = node.getSkin();
    if (headMeshes.includes(mesh.getName()) || headMeshes.includes(node.getName())) { node.dispose(); continue; }
    if (!skin) throw new Error(`body mesh '${mesh.getName()}' has no skin`);
    const jointRegion = skin.listJoints().map((joint) => regionOfJoint(joint.getName()));
    const headIndex = new Set(skin.listJoints().flatMap((joint, index) => headJoints.includes(joint.getName()) ? [index] : []));
    for (const primitive of mesh.listPrimitives()) {
      if (primitive.getMode() !== 4) throw new Error(`body mesh '${mesh.getName()}': only triangle lists are split`);
      const joints = primitive.getAttribute("JOINTS_0")!, weights = primitive.getAttribute("WEIGHTS_0")!;
      const count = primitive.getAttribute("POSITION")!.getCount();
      const head = new Float64Array(count), share = Array.from({ length: count }, () => new Float64Array(BODY_REGIONS.length));
      const j: number[] = [], w: number[] = [];
      for (let vertex = 0; vertex < count; vertex += 1) {
        joints.getElement(vertex, j); weights.getElement(vertex, w);
        for (let k = 0; k < 4; k += 1) {
          if (!w[k]) continue;
          if (headIndex.has(j[k]!)) head[vertex]! += w[k]!;
          share[vertex]![jointRegion[j[k]!]!]! += w[k]!;
        }
      }
      const indices = primitive.getIndices() ? Array.from(primitive.getIndices()!.getArray()!) : Array.from({ length: count }, (_, index) => index);
      const byRegion: number[][] = BODY_REGIONS.map(() => []);
      for (let t = 0; t + 2 < indices.length; t += 3) {
        const corners = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
        if (corners.every((vertex) => head[vertex]! >= minWeight)) continue;
        let best = 0, bestShare = -1;
        for (let r = 0; r < BODY_REGIONS.length; r += 1) {
          const total = corners.reduce((sum, vertex) => sum + share[vertex]![r]!, 0);
          if (total > bestShare + 1e-9) { best = r; bestShare = total; }
        }
        byRegion[best]!.push(...corners);
      }
      byRegion.forEach((triangles, r) => {
        if (!triangles.length) return;
        regions[r]!.primitives.push(regionPrimitive(document, primitive, triangles));
        regions[r]!.skin ??= skin;
        counts[BODY_REGIONS[r]!.id]! += triangles.length / 3;
      });
    }
    node.dispose();
    mesh.dispose();
  }
  for (const { region, primitives, skin } of regions) {
    if (!primitives.length) continue;
    const mesh = document.createMesh(bodyRegionNode(region.id));
    for (const primitive of primitives) mesh.addPrimitive(primitive);
    scene.addChild(document.createNode(bodyRegionNode(region.id)).setMesh(mesh).setSkin(skin!));
  }
  return counts;
}
