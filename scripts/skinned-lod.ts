// Deformation-aware, index-only levels of detail for skinned meshes (#896).
//
// A level is a new index buffer over LOD0's own vertices (meshoptimizer's simplifier, as glTF-Transform's `simplify`
// uses it, but without the compaction that would give each level its own vertex buffer). Skin weights, UVs, colours,
// normals and every morph target therefore stay exactly LOD0's: a level never needs re-derived weights and a baked
// build or face never snaps to the base shape at a switch. `adapters/blender/lod.py` stays the recipe for static kits.
//
// "Deformation-aware": besides the rest positions, the simplifier is given each vertex's skinned position in sampled
// gameplay poses and its position under the strongest morph targets as attributes, so a collapse that would hold in
// the bind pose but tear at a bent elbow, a gripping hand or a heavy build costs error and is avoided.
//
// The weld that comes first merges only bitwise-identical vertices (every attribute and morph target equal) and is
// checked corner by corner, so the welded LOD0 draws exactly the source's triangles.
import { Accessor, type Animation, type Document, type Node, type Primitive } from "@gltf-transform/core";
import { weld } from "@gltf-transform/functions";
import { MeshoptSimplifier, type SimplifierFlags } from "meshoptimizer";

export type Mat4 = Float64Array;
type Trs = { t: number[]; r: number[]; s: number[] };

export function identity(): Mat4 {
  const m = new Float64Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

/** Column-major a × b. */
export function multiply(a: ArrayLike<number>, b: ArrayLike<number>): Mat4 {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) {
    let sum = 0;
    for (let k = 0; k < 4; k += 1) sum += a[k * 4 + r]! * b[c * 4 + k]!;
    out[c * 4 + r] = sum;
  }
  return out;
}

export function compose({ t, r, s }: Trs): Mat4 {
  const [x, y, z, w] = r as [number, number, number, number];
  const m = new Float64Array(16);
  m[0] = (1 - 2 * (y * y + z * z)) * s[0]!;
  m[1] = 2 * (x * y + z * w) * s[0]!;
  m[2] = 2 * (x * z - y * w) * s[0]!;
  m[4] = 2 * (x * y - z * w) * s[1]!;
  m[5] = (1 - 2 * (x * x + z * z)) * s[1]!;
  m[6] = 2 * (y * z + x * w) * s[1]!;
  m[8] = 2 * (x * z + y * w) * s[2]!;
  m[9] = 2 * (y * z - x * w) * s[2]!;
  m[10] = (1 - 2 * (x * x + y * y)) * s[2]!;
  m[12] = t[0]!;
  m[13] = t[1]!;
  m[14] = t[2]!;
  m[15] = 1;
  return m;
}

function slerp(a: number[], b: number[], u: number): number[] {
  let dot = a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]! + a[3]! * b[3]!;
  const sign = dot < 0 ? -1 : 1;
  dot *= sign;
  if (dot > 0.9995) {
    const q = a.map((value, i) => value + (b[i]! * sign - value) * u);
    const length = Math.hypot(...q);
    return q.map((value) => value / length);
  }
  const theta = Math.acos(dot), sin = Math.sin(theta);
  const wa = Math.sin((1 - u) * theta) / sin, wb = (Math.sin(u * theta) / sin) * sign;
  return a.map((value, i) => value * wa + b[i]! * wb);
}

/** Local TRS overrides of one clip at `time`, keyed by target node name. */
export function sampleClip(animation: Animation, time: number): Map<string, Partial<Trs>> {
  const pose = new Map<string, Partial<Trs>>();
  for (const channel of animation.listChannels()) {
    const node = channel.getTargetNode(), sampler = channel.getSampler(), path = channel.getTargetPath();
    if (!node || !sampler || (path !== "translation" && path !== "rotation" && path !== "scale")) continue;
    const input = sampler.getInput()!, output = sampler.getOutput()!;
    const times = input.getArray()!, size = path === "rotation" ? 4 : 3;
    const cubic = sampler.getInterpolation() === "CUBICSPLINE";
    const value = (key: number) => output.getElement(cubic ? key * 3 + 1 : key, new Array(size));
    let next = 0;
    while (next < times.length && times[next]! <= time) next += 1;
    let sampled: number[];
    if (next === 0) sampled = value(0);
    else if (next === times.length) sampled = value(times.length - 1);
    else {
      const t0 = times[next - 1]!, t1 = times[next]!, u = (time - t0) / (t1 - t0);
      const a = value(next - 1), b = value(next);
      if (sampler.getInterpolation() === "STEP") sampled = a;
      else sampled = path === "rotation" ? slerp(a, b, u) : a.map((x, i) => x + (b[i]! - x) * u);
    }
    const entry = pose.get(node.getName()) ?? {};
    entry[path === "translation" ? "t" : path === "rotation" ? "r" : "s"] = sampled;
    pose.set(node.getName(), entry);
  }
  return pose;
}

/** World matrices of every node of `document`, with a clip's local overrides applied by node name. */
export function worldMatrices(document: Document, pose: Map<string, Partial<Trs>> = new Map()): Map<Node, Mat4> {
  const world = new Map<Node, Mat4>();
  const visit = (node: Node, parent: Mat4) => {
    const override = pose.get(node.getName()) ?? {};
    const local = compose({
      t: override.t ?? node.getTranslation(),
      r: override.r ?? node.getRotation(),
      s: override.s ?? node.getScale(),
    });
    const matrix = multiply(parent, local);
    world.set(node, matrix);
    for (const child of node.listChildren()) visit(child, matrix);
  };
  for (const scene of document.getRoot().listScenes()) for (const node of scene.listChildren()) visit(node, identity());
  return world;
}

/** Positions of one skinned primitive under the given world matrices (linear blend skinning, as both clients draw). */
export function skinnedPositions(node: Node, primitive: Primitive, world: Map<Node, Mat4>, morph?: { weights: number[] }): Float32Array {
  const skin = node.getSkin();
  if (!skin) throw new Error(`node '${node.getName()}' has no skin`);
  const joints = skin.listJoints(), ibm = skin.getInverseBindMatrices()!;
  const jointMatrices = joints.map((joint, index) => multiply(world.get(joint)!, ibm.getElement(index, new Array(16))));
  const position = primitive.getAttribute("POSITION")!, jointsAttribute = primitive.getAttribute("JOINTS_0")!;
  const weightsAttribute = primitive.getAttribute("WEIGHTS_0")!;
  const targets = primitive.listTargets().map((target) => target.getAttribute("POSITION"));
  const out = new Float32Array(position.getCount() * 3);
  const p = [0, 0, 0], d = [0, 0, 0], j = [0, 0, 0, 0], w = [0, 0, 0, 0];
  for (let v = 0; v < position.getCount(); v += 1) {
    position.getElement(v, p);
    if (morph) {
      for (const [index, weight] of morph.weights.entries()) {
        if (!weight || !targets[index]) continue;
        targets[index]!.getElement(v, d);
        for (let k = 0; k < 3; k += 1) p[k]! += d[k]! * weight;
      }
    }
    jointsAttribute.getElement(v, j);
    weightsAttribute.getElement(v, w);
    let x = 0, y = 0, z = 0;
    for (let k = 0; k < 4; k += 1) {
      if (!w[k]) continue;
      const m = jointMatrices[j[k]!]!;
      x += w[k]! * (m[0]! * p[0]! + m[4]! * p[1]! + m[8]! * p[2]! + m[12]!);
      y += w[k]! * (m[1]! * p[0]! + m[5]! * p[1]! + m[9]! * p[2]! + m[13]!);
      z += w[k]! * (m[2]! * p[0]! + m[6]! * p[1]! + m[10]! * p[2]! + m[14]!);
    }
    out[v * 3] = x;
    out[v * 3 + 1] = y;
    out[v * 3 + 2] = z;
  }
  return out;
}

/** Every attribute and morph-target element of each index-buffer corner, as raw values. */
function cornerSnapshot(primitive: Primitive): Map<string, number[]> {
  const indices = primitive.getIndices();
  const count = indices ? indices.getCount() : primitive.getAttribute("POSITION")!.getCount();
  const streams: [string, Accessor][] = [
    ...primitive.listSemantics().map((semantic) => [semantic, primitive.getAttribute(semantic)!] as [string, Accessor]),
    ...primitive.listTargets().flatMap((target, t) =>
      target.listSemantics().map((semantic) => [`target${t}.${semantic}`, target.getAttribute(semantic)!] as [string, Accessor])),
  ];
  const snapshot = new Map<string, number[]>();
  for (const [name, accessor] of streams) {
    const array = accessor.getArray()!, size = accessor.getElementSize(), values: number[] = new Array(count * size);
    for (let corner = 0; corner < count; corner += 1) {
      const vertex = indices ? indices.getScalar(corner) : corner;
      for (let k = 0; k < size; k += 1) values[corner * size + k] = array[vertex * size + k]!;
    }
    snapshot.set(`${name}:${accessor.getComponentType()}:${accessor.getNormalized()}`, values);
  }
  return snapshot;
}

export type WeldReport = { verticesBefore: number; verticesAfter: number; triangles: number };

/**
 * glTF-Transform's `weld` on one document, then a corner-by-corner proof that it was lossless: every triangle corner
 * still reads bitwise the same position, normal, UV, colour, joints, weights and morph-target deltas.
 */
export async function weldLossless(document: Document): Promise<Map<Primitive, WeldReport>> {
  const primitives = document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives());
  const before = new Map(primitives.map((primitive) => [primitive, {
    snapshot: cornerSnapshot(primitive),
    vertices: primitive.getAttribute("POSITION")!.getCount(),
  }]));
  await document.transform(weld());
  const reports = new Map<Primitive, WeldReport>();
  for (const [primitive, { snapshot, vertices }] of before) {
    const after = cornerSnapshot(primitive);
    if (after.size !== snapshot.size) throw new Error("weld changed a primitive's attribute set");
    for (const [key, values] of snapshot) {
      const welded = after.get(key);
      if (!welded || welded.length !== values.length || welded.some((value, i) => !Object.is(value, values[i]))) {
        throw new Error(`weld was not lossless for ${key}`);
      }
    }
    const indices = primitive.getIndices()!;
    reports.set(primitive, { verticesBefore: vertices, verticesAfter: primitive.getAttribute("POSITION")!.getCount(), triangles: indices.getCount() / 3 });
  }
  return reports;
}

export type LevelResult = { indices: Uint32Array; triangles: number; errorM: number; limitedBy: "ratio" | "error" };

/** What the simplifier weighs for one primitive: rest positions (metres) and interleaved attributes with weights. */
export type SimplifyInput = {
  positions: Float32Array;
  attributes: Float32Array;
  weights: number[];
  lock: Uint8Array | null;
  /** Keep open borders in place: body-region cuts and garment hems, so neighbouring parts stay stitched. */
  lockBorder: boolean;
  /** Let small isolated pieces (studs, rivets) go when that stays within the error cap. */
  prune: boolean;
};

/**
 * One index-only level: `source` (LOD0's or the previous level's indices) simplified towards `targetTriangles`,
 * stopping earlier where the combined position, pose, morph and attribute error would exceed `maxErrorM` (absolute,
 * metres).
 */
export function simplifyIndexOnly(source: Uint32Array, input: SimplifyInput, targetTriangles: number, maxErrorM: number): LevelResult {
  if (!MeshoptSimplifier.supported) throw new Error("meshoptimizer's simplifier is not supported here");
  const flags: SimplifierFlags[] = ["ErrorAbsolute"];
  if (input.lockBorder) flags.push("LockBorder");
  if (input.prune) flags.push("Prune");
  const target = Math.max(1, Math.floor(targetTriangles)) * 3;
  const [indices, error] = MeshoptSimplifier.simplifyWithAttributes(
    source, input.positions, 3, input.attributes, input.weights.length, input.weights, input.lock, target, maxErrorM, flags,
  );
  return { indices, triangles: indices.length / 3, errorM: error, limitedBy: indices.length > target ? "error" : "ratio" };
}

/** Normalised floats of an accessor, element by element (dequantised where the accessor is normalised). */
export function readFloats(accessor: Accessor): Float32Array {
  const size = accessor.getElementSize(), out = new Float32Array(accessor.getCount() * size), element = new Array(size);
  for (let i = 0; i < accessor.getCount(); i += 1) {
    accessor.getElement(i, element);
    for (let k = 0; k < size; k += 1) out[i * size + k] = element[k];
  }
  return out;
}

export async function simplifierReady() {
  await MeshoptSimplifier.ready;
}
