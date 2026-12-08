// Levels of detail for the humanoid body and every garment of the library (#995, docs/levels-of-detail.md#characters):
// one chain per piece, so a character assembles its levels from whatever it wears (one rig, shared clips, garments as
// data; no outfit is prebuilt).
//
// Each level is index-only over the piece's LOD0 vertices (the Ranger pilot's route, scripts/skinned-lod.ts): skin
// weights, normals, UVs, colours and every morph target stay LOD0's, so the rig, the sockets, the clips and a body's
// build, age and face keep working on every level, and nothing of LOD0 is rebuilt or moved. Detail a level drops keeps
// LOD0's vertex normals at the corners it keeps, so its shading reads as before; the garments' metre UVs tile shared
// textures, so a level has no map of its own to bake detail into. No level changes gameplay geometry: the game's
// capsules and hit volumes follow the rig, which every level shares.
//
// The simplifier weighs each vertex's rest position, its positions in four bent poses (shoulders, elbows, wrists, hips,
// knees, ankles, spine and neck about two axes; the garment build has no clips) and under the primitive's two strongest
// morph targets, its normal and its UV, so a collapse that would hold at rest but tear at a bent joint or a heavy build
// costs error. Open borders (body-region cuts, hems) stay locked where the level's share allows it.
import path from "node:path";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { Document, NodeIO, type Node } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { cloneDocument, compactPrimitive } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier, type SimplifierFlags } from "meshoptimizer";
import { indexOnlyLevelsGlb, indexOnlyLevelsGltf, type IndexOnlyLevel } from "../src/gltf-index-levels.js";
import { checkLodChain, checkLodChainDocuments, KIT_LOD_CHAIN_FOV_Y, KIT_LOD_POLICY, LOD_LEVEL_SHARES, LOD_TIERS, lodChain, type LodChain, type LodLevelName } from "../src/kit-lod-policy.js";
import { measureLodSilhouettes } from "../src/kit-lod-silhouette.js";
import { readFloats, simplifierReady, skinnedPositions, worldMatrices } from "./skinned-lod.ts";

type Json = Record<string, any>;
type Vec3 = [number, number, number];

/**
 * Triangles per square metre of a piece's rest surface at lod4 (#1002, #1026): about 600 for a dressed figure (the
 * Ranger 616, the farmer 706, all five report figures 563-902), where lod4 starts at about 40 m on the browser camera and
 * a figure is some 50 px tall. A level of this kind is sized by the piece's surface, not its share of LOD0, so a densely
 * modelled piece (plate, a wound rope belt) gives up more than a plain one; pieces cannot see what covers them, so many
 * overlapping layers (the Warden's plate) stay heavier. It is also the floor of the levels before (HUMANOID_LOD_FLOOR_PER_M2).
 */
export const HUMANOID_LOD4_TRIANGLES_PER_M2 = 150;
/**
 * The mesh levels: lod1-lod3 at an aimed share of LOD0's triangles, a little under the policy's 50, 25 and 10 %;
 * lod4 and the impostor (a skinned proxy, #1002) at a density over the piece's surface, the proxy half of lod4's (a quarter lost the arms and opened the hem in a posed figure).
 */
export const HUMANOID_LOD_LEVELS = [
  { level: "lod1", share: 0.49 }, { level: "lod2", share: 0.24 }, { level: "lod3", share: 0.095 },
  { level: "lod4", perM2: HUMANOID_LOD4_TRIANGLES_PER_M2 },
  { level: "impostor", perM2: HUMANOID_LOD4_TRIANGLES_PER_M2 / 2 },
] as const satisfies readonly ({ level: LodLevelName; share: number } | { level: LodLevelName; perM2: number })[];
/**
 * The minimum density (#1026), triangles per square metre of each primitive's rest surface: lod1 to lod4 keep at least
 * lod4's and the proxy its own, however lean LOD0 is, never more than the level before. Without it the leaner full detail
 * of #1003 thinned the far levels with their shares (the Ranger's lod4 298 triangles, its silhouette at 40 m 0.71).
 */
export const HUMANOID_LOD_FLOOR_PER_M2: Record<LodLevelName, number> = {
  lod0: 0, lod1: HUMANOID_LOD4_TRIANGLES_PER_M2, lod2: HUMANOID_LOD4_TRIANGLES_PER_M2, lod3: HUMANOID_LOD4_TRIANGLES_PER_M2,
  lod4: HUMANOID_LOD4_TRIANGLES_PER_M2, impostor: HUMANOID_LOD4_TRIANGLES_PER_M2 / 2,
};
/**
 * lod1 to lod3 simplify no further than this many pixels where they start (1080p on the high tier: 6.4 mm at lod1, 2.6 cm
 * at lod3, #1026). A full detail within its budget (#1003) has few cheap collapses left, so its levels halve where that
 * stays within it and stop above where it does not, as a floor; the error is the simplifier's, over the rest and bent
 * poses, the morph targets, normals and UVs.
 */
export const HUMANOID_LOD_ERROR_PIXELS = 1.5;
/** A primitive a density level would give fewer triangles than this (an eye, a stud, a buckle) is left out there. */
export const HUMANOID_MIN_PRIMITIVE_TRIANGLES = 4;
/**
 * Where lod0 to lod4 end, in metres at the policy's 60 degree reference FOV on the high tier (#1002): about 5, 10, 20, 40
 * and 80 m on the browser's 50 degree camera (each times tan 25° / tan 30°, 0.808, here). Every piece of a figure
 * declares the figure's bounding sphere (the body's at rest), so a dressed figure switches as a whole.
 */
export const HUMANOID_LOD_DISTANCES = [4, 8, 16, 32, 64] as const;
/** The browser camera's vertical field of view, for the documented switch distances and the review sheets. */
export const BROWSER_FOV_Y = 50;
/** A distance at the policy's 60 degree reference as it is on the browser's 50 degree camera. */
export const toBrowserDistance = (distance: number) => distance * Math.tan(Math.PI / 6) / Math.tan((BROWSER_FOV_Y / 2) * Math.PI / 180);
/**
 * A garment that hides no body region and keeps at least nine tenths of its LOD0 vertices within this many pixels of the
 * body where lod4 starts (1080p on the high tier) is dropped from lod4 on (#1002): a belt or a bracer adds less than a
 * pixel to the figure there. The impostor keeps the same pieces as lod4, so a far figure keeps every colour lod4 shows.
 */
export const HUMANOID_DROP_PIXELS = 1;
/** The variant suffix of a piece's levels entry or download (`male.lods`, `default.lods`). */
export const HUMANOID_LOD_SUFFIX = "lods";
export const humanoidLevelsVariant = (variant: string) => `${variant}.${HUMANOID_LOD_SUFFIX}`;
/** The policy rule for consumers, beside KIT_LOD_POLICY: how a chain's levels map onto the levels file. */
export const HUMANOID_LOD_RULE = "Every level after lod0 is in the piece's levels entry (`<variant>.lods`): one glTF scene per level, named after it "
  + "(lod1, lod2, lod3, lod4, impostor; the default scene is lod1), holding the rig and that level's mesh nodes (`<LOD0 node>.<level>`). A level reads LOD0's vertex "
  + "buffer, skin, morph targets and materials and has only its own indices, so bind and pose it exactly as LOD0. The impostor is "
  + "a skinned proxy, not a card: draw it like any other level. Every piece of one "
  + "figure declares that figure's bounding sphere, so switch a dressed figure as a whole: pick the level from the body's chain and "
  + "draw every worn piece at the same level. A region a garment hides stays hidden at every level. A level mesh lists in "
  + "`extras.lod0Primitives` which LOD0 primitive each of its primitives draws; one a level leaves no triangle of (a small loose "
  + "part) is left out, and a mesh with none left has no node at that level. A piece whose level has 0 triangles (a belt or bracer "
  + "under a pixel there) draws nothing at that level or any later one.";

/** Local axes the poses bend each joint about, and how far (degrees). */
const BENDS: readonly [string, number][] = [
  ["upperarm", 55], ["lowerarm", 85], ["hand", 40], ["thigh", 55], ["calf", 85], ["foot", 30], ["spine_02", 20], ["neck_01", 25],
];
const POSE_AXES: readonly Vec3[] = [[1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1]];
const WEIGHTS = { pose: 1, morph: 1, normal: 0.25, uv: 0.5 } as const;

function quaternion(axis: Vec3, degrees: number): number[] {
  const half = (degrees * Math.PI) / 360, s = Math.sin(half);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(half)];
}
function multiplyQuaternions(a: number[], b: number[]): number[] {
  const [ax, ay, az, aw] = a as [number, number, number, number], [bx, by, bz, bw] = b as [number, number, number, number];
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}

/** The four bent poses' world matrices: every joint named in BENDS (both sides) turned about one local axis. */
export function bentPoses(document: Document) {
  const nodes = document.getRoot().listNodes();
  return POSE_AXES.map((axis) => {
    const pose = new Map<string, { r: number[] }>();
    for (const node of nodes) {
      const bend = BENDS.find(([joint]) => node.getName() === joint || node.getName() === `${joint}_l` || node.getName() === `${joint}_r`);
      if (bend) pose.set(node.getName(), { r: multiplyQuaternions(node.getRotation(), quaternion(axis, bend[1])) });
    }
    return worldMatrices(document, pose);
  });
}

/** The skinned mesh nodes of a document in glTF node order, as src/gltf-index-levels.ts copies them. */
export function skinnedMeshNodes(document: Document): Node[] {
  return document.getRoot().listNodes().filter((node) => node.getMesh() && node.getSkin());
}

type Prim = { mesh: number; primitive: number; lod0: Uint32Array; positions: Float32Array; attributes: Float32Array; weights: number[]; shapeWeights: number[]; areaM2: number };
export type LevelReport = { level: LodLevelName; triangles: number; errorM: number; borders: "locked" | "free" | "dropped"; floor?: number };

/** The area of a triangle list (square metres). */
export function surfaceArea(positions: ArrayLike<number>, indices: ArrayLike<number>): number {
  let area = 0;
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t]! * 3, b = indices[t + 1]! * 3, c = indices[t + 2]! * 3;
    const u = [positions[b]! - positions[a]!, positions[b + 1]! - positions[a + 1]!, positions[b + 2]! - positions[a + 2]!];
    const v = [positions[c]! - positions[a]!, positions[c + 1]! - positions[a + 1]!, positions[c + 2]! - positions[a + 2]!];
    area += Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!) / 2;
  }
  return area;
}
export type PieceLevels = { lod0: number; levels: (IndexOnlyLevel & LevelReport)[]; meshTriangles: Record<string, number[]> };

/** What the simplifier weighs for each primitive of every skinned mesh node. */
function primitives(document: Document): Prim[] {
  const rest = worldMatrices(document), poses = bentPoses(document);
  const meshes = document.getRoot().listMeshes();
  const seen = new Set<number>();
  return skinnedMeshNodes(document).flatMap((node) => {
    const mesh = meshes.indexOf(node.getMesh()!);
    if (seen.has(mesh)) return [];
    seen.add(mesh);
    return node.getMesh()!.listPrimitives().map((primitive, index) => {
      const positions = skinnedPositions(node, primitive, rest);
      const count = positions.length / 3;
      // The two morph targets that move the primitive most, each at full weight.
      const targets = primitive.listTargets().map((target, t) => {
        const delta = target.getAttribute("POSITION");
        let largest = 0;
        if (delta) for (let v = 0; v < count; v += 1) largest = Math.max(largest, Math.hypot(...delta.getElement(v, [0, 0, 0])));
        return { t, largest };
      }).sort((a, b) => b.largest - a.largest || a.t - b.t).slice(0, 2).filter(({ largest }) => largest > 0);
      const morphed = targets.map(({ t }) => skinnedPositions(node, primitive, rest, { weights: primitive.listTargets().map((_x, i) => (i === t ? 1 : 0)) }));
      const posed = poses.map((world) => skinnedPositions(node, primitive, world));
      const normal = primitive.getAttribute("NORMAL"), uv = primitive.getAttribute("TEXCOORD_0");
      const streams = [
        ...posed.map((data) => ({ data, size: 3, weight: WEIGHTS.pose, shape: true })),
        ...morphed.map((data) => ({ data, size: 3, weight: WEIGHTS.morph, shape: true })),
        ...(normal ? [{ data: readFloats(normal), size: 3, weight: WEIGHTS.normal, shape: false }] : []),
        ...(uv ? [{ data: readFloats(uv), size: 2, weight: WEIGHTS.uv, shape: false }] : []),
      ];
      const stride = streams.reduce((sum, stream) => sum + stream.size, 0), attributes = new Float32Array(count * stride);
      for (let v = 0; v < count; v += 1) {
        let offset = v * stride;
        for (const stream of streams) for (let k = 0; k < stream.size; k += 1) attributes[offset++] = stream.data[v * stream.size + k]!;
      }
      const indices = primitive.getIndices();
      const lod0 = indices ? Uint32Array.from(indices.getArray()!) : Uint32Array.from({ length: count }, (_x, i) => i);
      return { mesh, primitive: index, lod0, positions, attributes, weights: streams.flatMap((stream) => new Array(stream.size).fill(stream.weight)),
        // The density levels (lod4, the proxy) spend their error on shape alone: normals and UVs no longer hold a vertex.
        shapeWeights: streams.flatMap((stream) => new Array(stream.size).fill(stream.shape ? stream.weight : 0)), areaM2: surfaceArea(positions, lod0) };
    });
  });
}

/**
 * How far a level may go to reach its share, in order: open borders locked, then free, then permissive across attribute
 * seams, then letting small loose parts (studs, rivets, eyelets) go.
 */
const SIMPLIFY_MODES: readonly { flags: SimplifierFlags[]; borders: "locked" | "free" }[] = [
  { flags: ["LockBorder"], borders: "locked" }, { flags: [], borders: "free" }, { flags: ["Permissive"], borders: "free" },
  { flags: ["Permissive", "Prune"], borders: "free" },
];

function simplify(prim: Prim, source: Uint32Array, target: number, flags: readonly SimplifierFlags[], weights = prim.weights, lock: Uint8Array | null = null, maxError = 0.5) {
  const [indices, error] = MeshoptSimplifier.simplifyWithAttributes(source, prim.positions, 3, prim.attributes, weights.length, weights, lock,
    Math.max(1, Math.floor(target)) * 3, maxError, ["ErrorAbsolute", ...flags]);
  return { indices, errorM: error };
}

/** The full-detail budget leaves a loose part of at most this many triangles whole (a buckle, a rivet, an eyelet, a stud). */
export const HUMANOID_BUDGET_KEEP_PART_TRIANGLES = 24;

/**
 * Locks for every vertex of a loose part of at most `maxTriangles` triangles: triangles joined by shared vertices or
 * by vertices at one position (a cut mesh is split at its UV seams, so its islands are not parts).
 */
function smallPartLocks(indices: Uint32Array, positions: Float32Array, maxTriangles: number) {
  const vertexCount = positions.length / 3;
  const parent = Array.from({ length: vertexCount }, (_x, i) => i);
  const find = (a: number): number => { while (parent[a] !== a) { parent[a] = parent[parent[a]!]!; a = parent[a]!; } return a; };
  const at = new Map<string, number>();
  for (let v = 0; v < vertexCount; v += 1) {
    const key = `${Math.round(positions[v * 3]! * 1e5)},${Math.round(positions[v * 3 + 1]! * 1e5)},${Math.round(positions[v * 3 + 2]! * 1e5)}`;
    const other = at.get(key);
    if (other === undefined) at.set(key, v); else parent[find(v)] = find(other);
  }
  for (let t = 0; t < indices.length; t += 3) for (const k of [1, 2]) parent[find(indices[t + k]!)] = find(indices[t]!);
  const size = new Map<number, number>();
  for (let t = 0; t < indices.length; t += 3) { const root = find(indices[t]!); size.set(root, (size.get(root) ?? 0) + 1); }
  const lock = new Uint8Array(vertexCount);
  for (let t = 0; t < indices.length; t += 3) if (size.get(find(indices[t]!))! <= maxTriangles) for (const k of [0, 1, 2]) lock[indices[t + k]!] = 1;
  return lock;
}

export type PieceBudget = { budget: number; authored: number; triangles: number; errorM: number };

/** The full-detail budget simplifies no further than this error (metres, with the simplifier's attribute weights). */
export const HUMANOID_BUDGET_MAX_ERROR = 0.01;

/**
 * A piece's full detail within its triangle budget (#1003, players about 15k and townsfolk about 8k a dressed figure):
 * LOD0 itself simplified by the levels' deformation-aware simplifier (rest and bent poses, the two strongest morph
 * targets, normals and UVs) to the smallest error that brings the whole piece within its budget, so the densest,
 * flattest parts give up most; open borders stay locked, so region cuts, hems and the seams between zones stay closed,
 * and small loose parts (HUMANOID_BUDGET_KEEP_PART_TRIANGLES: buckles, rivets, eyelets) whole. Then each primitive's
 * vertex streams are compacted to the vertices it draws: kept vertices keep their skin weights, normals, UVs and morph
 * offsets, so the rig, sockets, clips and morphs work as before. A piece within its budget is left as it is; a piece
 * the error ceiling (HUMANOID_BUDGET_MAX_ERROR) stops above its budget ends there, and its recipe has to give up more.
 */
export async function budgetPiece(document: Document, budget: number): Promise<PieceBudget> {
  await simplifierReady();
  const prims = primitives(document);
  const authored = prims.reduce((sum, prim) => sum + prim.lod0.length / 3, 0);
  if (authored <= budget) return { budget, authored, triangles: authored, errorM: 0 };
  const locks = prims.map((prim) => smallPartLocks(prim.lod0, prim.positions, HUMANOID_BUDGET_KEEP_PART_TRIANGLES));
  const at = (error: number) => {
    const results = prims.map((prim, i) => simplify(prim, prim.lod0, 1, ["LockBorder"], prim.weights, locks[i]!, error));
    return { results, triangles: results.reduce((sum, result) => sum + result.indices.length / 3, 0) };
  };
  // The smallest error within the budget, by bisection on a log scale up to the ceiling.
  let best = at(HUMANOID_BUDGET_MAX_ERROR), low = 1e-5, high = HUMANOID_BUDGET_MAX_ERROR;
  if (best.triangles <= budget) for (let round = 0; round < 24; round += 1) {
    const mid = Math.sqrt(low * high), trial = at(mid);
    if (trial.triangles <= budget) { best = trial; high = mid; } else low = mid;
  }
  const meshes = document.getRoot().listMeshes(), buffer = document.getRoot().listBuffers()[0]!;
  prims.forEach((prim, i) => {
    const primitive = meshes[prim.mesh]!.listPrimitives()[prim.primitive]!;
    primitive.setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint32Array(best.results[i]!.indices)).setBuffer(buffer));
    const sparse = primitive.listTargets().map((target) => target.listAttributes().map((accessor) => accessor.getSparse()));
    // The zones of a cut mesh share their vertex accessors and even their morph targets (a cloned primitive keeps its
    // source's targets), and compaction rewrites both in place: give the primitive its own copies first.
    const targets = primitive.listTargets();
    for (const target of targets) primitive.removeTarget(target);
    for (const target of targets) primitive.addTarget(target.clone());
    for (const accessor of primitive.listAttributes()) primitive.swap(accessor, accessor.clone());
    for (const target of primitive.listTargets()) for (const accessor of target.listAttributes()) target.swap(accessor, accessor.clone());
    compactPrimitive(primitive);
    // Compaction writes new morph accessors without the sparse flag; keep it (a target that moves no kept vertex is all
    // zeros, which only a sparse accessor stores as such).
    primitive.listTargets().forEach((target, t) => target.listAttributes().forEach((accessor, a) => accessor.setSparse(sparse[t]![a]!)));
  });
  return { budget, authored, triangles: best.triangles, errorM: Math.max(0, ...best.results.map((result) => result.errorM)) };
}

/**
 * The index-only levels of one piece (a body or a garment variant, LOD0 as shipped): lod1 to lod3 at about 50, 25 and
 * 10 % of LOD0, lod4 and the skinned proxy at a density over each primitive's rest surface
 * (HUMANOID_LOD4_TRIANGLES_PER_M2), each halving the level before where it can (#960) and keeping a floor where it
 * cannot (#1026): no level under the minimum density (HUMANOID_LOD_FLOOR_PER_M2), and lod1 to lod3 no further than
 * HUMANOID_LOD_ERROR_PIXELS where they start; a level the floor holds above half the level before records it
 * (`floor`). Every level is simplified from LOD0 itself, never from the level before, so a collapse at one level does not
 * carry into the next. A primitive that cannot shrink as far (a region cut, a hem, a small strap) leaves the rest of the
 * piece to give up more; only when the piece cannot reach its goal that way does the level take the next mode
 * (SIMPLIFY_MODES). A primitive a density level would give fewer than HUMANOID_MIN_PRIMITIVE_TRIANGLES is left out there;
 * `dropFrom` leaves the whole piece out from that level on.
 */
export function humanoidPieceLevels(document: Document, { dropFrom }: { dropFrom?: LodLevelName } = {}): PieceLevels {
  const prims = primitives(document);
  const lod0 = prims.reduce((sum, prim) => sum + prim.lod0.length / 3, 0);
  const levels: PieceLevels["levels"] = [];
  let previous = prims.map((prim) => prim.lod0), previousTriangles = lod0, dropped = false;
  for (const spec of HUMANOID_LOD_LEVELS) {
    const { level } = spec;
    dropped ||= level === dropFrom;
    // Each primitive's aim: its share of LOD0 (at most half the level before) or the level's density over its surface,
    // never under the floor nor over the level before. A density level leaves out a primitive it would give a sliver.
    const floors = prims.map((prim, i) => Math.min(previous[i]!.length / 3, prim.areaM2 * HUMANOID_LOD_FLOOR_PER_M2[level]));
    const aims = prims.map((prim, i) => {
      const before = previous[i]!.length / 3;
      if (dropped || !before) return 0;
      if ("share" in spec) return Math.max(Math.min((prim.lod0.length / 3) * spec.share, before / 2), floors[i]!);
      const aim = Math.min(prim.areaM2 * spec.perM2, before);
      return aim < HUMANOID_MIN_PRIMITIVE_TRIANGLES ? 0 : aim;
    });
    const halving = "share" in spec ? Math.min(lod0 * spec.share, previousTriangles / 2) : previousTriangles / 2;
    const floor = aims.reduce((sum, aim, i) => sum + (aim > 0 ? floors[i]! : 0), 0);
    const goal = Math.floor("share" in spec ? Math.max(halving, floor) : Math.min(aims.reduce((sum, aim) => sum + aim, 0), Math.max(halving, floor)));
    // The share levels' error bound; the density levels are bound by their density alone.
    const maxError = "share" in spec ? HUMANOID_LOD_ERROR_PIXELS * pixelAtSwitch(level) : 0.5;
    let results: ReturnType<typeof simplify>[] = [], borders: LevelReport["borders"] = dropped ? "dropped" : "locked";
    if (!dropped) for (const mode of SIMPLIFY_MODES) {
      let scale = 1;
      for (let round = 0; round < 10; round += 1) {
        results = prims.map((prim, i) => (aims[i]! > 0
          ? simplify(prim, prim.lod0, Math.min(aims[i]! * scale, previous[i]!.length / 3), mode.flags, "share" in spec ? prim.weights : prim.shapeWeights, null, maxError)
          : { indices: new Uint32Array(0), errorM: 0 }));
        const triangles = results.reduce((sum, result) => sum + result.indices.length / 3, 0);
        if (triangles <= goal) break;
        scale *= Math.max(0.5, (goal / triangles) * 0.98);
      }
      borders = mode.borders;
      if (results.reduce((sum, result) => sum + result.indices.length / 3, 0) <= goal) break;
    }
    if (dropped) results = prims.map(() => ({ indices: new Uint32Array(0), errorM: 0 }));
    const triangles = results.reduce((sum, result) => sum + result.indices.length / 3, 0);
    const meshes = new Map<number, Uint32Array[]>();
    prims.forEach((prim, i) => {
      const list = meshes.get(prim.mesh) ?? [];
      list[prim.primitive] = results[i]!.indices;
      meshes.set(prim.mesh, list);
    });
    levels.push({ name: level, meshes, level, triangles, errorM: Math.max(0, ...results.map((result) => result.errorM)), borders,
      // Kept above half the level before or its share band by the floor (density or error): the chain check allows it.
      ...(triangles > Math.floor(halving) || triangles / lod0 > (LOD_LEVEL_SHARES[level as keyof typeof LOD_LEVEL_SHARES]?.max ?? 1) ? { floor: triangles } : {}) });
    previous = results.map((result) => result.indices);
    previousTriangles = triangles;
  }
  const names = document.getRoot().listMeshes().map((mesh) => mesh.getName());
  const meshTriangles: Record<string, number[]> = {};
  for (const prim of prims) {
    const name = names[prim.mesh]!;
    const row = meshTriangles[name] ?? (meshTriangles[name] = levels.map(() => 0).concat(0));
    row[0]! += prim.lod0.length / 3;
    levels.forEach((level, l) => { row[l + 1]! += level.meshes.get(prim.mesh)![prim.primitive]!.length / 3; });
  }
  return { lod0, levels, meshTriangles };
}

/** A self-contained copy of LOD0 drawing one level (for the silhouettes and the document checks), without textures. */
export async function levelDocument(document: Document, level: IndexOnlyLevel | undefined): Promise<Document> {
  const copy = cloneDocument(document);
  for (const extension of copy.getRoot().listExtensionsUsed()) {
    if (extension.extensionName === "EXT_meshopt_compression" || extension.extensionName === "KHR_texture_basisu") extension.dispose();
  }
  for (const texture of copy.getRoot().listTextures()) texture.dispose();
  if (level) {
    const meshes = copy.getRoot().listMeshes();
    for (const [mesh, indices] of level.meshes) meshes[mesh]!.listPrimitives().forEach((primitive, p) => {
      // A primitive the level leaves nothing of is not drawn (src/gltf-index-levels.ts leaves it out).
      if (!indices[p]!.length) { primitive.dispose(); return; }
      const accessor = copy.createAccessor().setType("SCALAR").setArray(new Uint32Array(indices[p]!)).setBuffer(copy.getRoot().listBuffers()[0]!);
      primitive.setIndices(accessor);
    });
  }
  return copy;
}

export const humanoidIo = () => new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });

/** A sphere's bounds as `lodChain` takes them (its box's centre and half diagonal give the sphere back). */
export function sphereBounds(sphere: { center: readonly number[]; radius: number }) {
  const half = sphere.radius / Math.sqrt(3);
  return { min: sphere.center.map((c) => c - half), max: sphere.center.map((c) => c + half) };
}

/** The rest-pose bounds of a document's skinned meshes (metres). */
export function restBounds(document: Document) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const rest = worldMatrices(document);
  for (const node of skinnedMeshNodes(document)) for (const primitive of node.getMesh()!.listPrimitives()) {
    const positions = skinnedPositions(node, primitive, rest);
    for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k += 1) {
      min[k] = Math.min(min[k]!, positions[i + k]!);
      max[k] = Math.max(max[k]!, positions[i + k]!);
    }
  }
  return { min, max };
}

export type MeasuredPiece = PieceLevels & { chain: LodChain; silhouette: { recipe: string }; floorMisses: string[]; drop?: { beyond: number; limitM: number } };

/**
 * A piece's measured kit-lod-chain-v1 chain: the figure's sphere, the levels' triangles and switches, the rig every
 * level keeps and the silhouettes against LOD0 at each switch (adapters/blender/lod_silhouette.py, one Blender run),
 * checked against the policy. `variant` is LOD0's; every later level names the levels entry.
 */
export async function measureHumanoidPiece(document: Document, built: PieceLevels, { variant, figureSphere, sockets, workspace, assetId }: {
  variant: string; figureSphere: { center: readonly number[]; radius: number }; sockets: readonly string[]; workspace: string; assetId: string;
}): Promise<MeasuredPiece> {
  await simplifierReady();
  const io = humanoidIo();
  const working = (index: number) => (index ? `${variant}.${HUMANOID_LOD_LEVELS[index - 1]!.level}` : variant);
  const levels = [undefined, ...built.levels];
  const documents: Record<string, Document> = {}, glbs: Record<string, Uint8Array> = {};
  for (const [index, level] of levels.entries()) {
    documents[working(index)] = await levelDocument(document, level);
    glbs[working(index)] = await io.writeBinary(documents[working(index)]!);
  }
  const joints = document.getRoot().listSkins()[0]!.listJoints().length;
  const unmeasured = lodChain({
    bounds: sphereBounds(figureSphere), coverage: "solid",
    levels: [{ level: "lod0", variant: working(0), triangles: built.lod0, distance: HUMANOID_LOD_DISTANCES[0] },
      ...built.levels.map((level, index) => ({ level: level.level, variant: working(index + 1), triangles: level.triangles, distance: HUMANOID_LOD_DISTANCES[index + 1] ?? null }))],
    rig: { joints, sockets: [...sockets], clips: [] },
  });
  // An empty level (a dropped piece) has nothing to measure: the silhouettes cover the levels before it.
  const firstEmpty = unmeasured.levels.findIndex((level, index) => index > 0 && level.triangles === 0);
  const drawn = firstEmpty < 0 ? unmeasured.levels.length : firstEmpty;
  const measured = drawn > 1 ? await measureLodSilhouettes({ ...unmeasured, levels: unmeasured.levels.slice(0, drawn) }, glbs, { workspace, assetId }) : undefined;
  const measuredChain = { ...unmeasured, levels: [...(measured?.chain.levels ?? unmeasured.levels.slice(0, 1)), ...unmeasured.levels.slice(drawn)] };
  // The silhouette floor is reported, not enforced (#1002): the switches are the owner's, and a level below the floor
  // at its switch is marked `belowSilhouetteFloor` in its `lods` entry for review rather than moved back.
  const problems = [...checkLodChain(measuredChain, { impostor: "skinned-proxy", floors: Object.fromEntries(built.levels.flatMap(({ level, floor }) => (floor ? [[level, floor]] : []))) }), ...checkLodChainDocuments(measuredChain, documents)];
  const floorMisses = problems.filter((problem) => SILHOUETTE_FLOOR_PROBLEM.test(problem));
  const failures = problems.filter((problem) => !SILHOUETTE_FLOOR_PROBLEM.test(problem));
  if (failures.length) throw new Error(`${assetId}: the LOD chain misses the policy (docs/levels-of-detail.md#kit-lod-policy):\n${failures.join("\n")}`);
  const levelsVariant = humanoidLevelsVariant(variant);
  const chain = { ...measuredChain, boundingSphere: { center: [...figureSphere.center], radius: figureSphere.radius },
    levels: measuredChain.levels.map((level, index) => ({ ...level, variant: index ? levelsVariant : variant })) };
  return { ...built, chain, silhouette: { recipe: measured?.observations.recipe ?? "" }, floorMisses };
}

/** checkLodChain's silhouette-floor problem, which the humanoid pieces report instead of failing on (#1002). */
const SILHOUETTE_FLOOR_PROBLEM = /^\w+: silhouette IoU [\d.]+ at its switch is below /;

/** The descriptor fields a piece's variant gains: its chain and each level's measured simplification. */
export function pieceLodFields(piece: MeasuredPiece): Json {
  return {
    lodChain: piece.chain,
    lods: piece.levels.map(({ level, triangles, errorM, borders, floor }) => ({ level, variant: piece.chain.levels[1]!.variant, scene: level, triangles, errorM: +errorM.toFixed(5), borders, ...(floor ? { floor } : {}),
      ...(piece.floorMisses.some((problem) => problem.startsWith(`${level}:`)) ? { belowSilhouetteFloor: true } : {}) })),
  };
}

export const HUMANOID_LOD_POLICY = { ...KIT_LOD_POLICY, levels: HUMANOID_LOD_RULE } as const;

/**
 * Each generic body's bounding sphere at rest (its rest bounds' centre and half diagonal, metres), which every piece
 * fitted to it declares. The body release build checks its body still has it (addBodyLevels).
 */
export const HUMANOID_FIGURE_SPHERES = {
  male: { center: [0, 0.9003, -0.0177], radius: 1.3087 },
  female: { center: [0, 0.8378, -0.0116], radius: 1.1743 },
} as const satisfies Record<string, { center: readonly number[]; radius: number }>;

/** The figure a body download key belongs to (`humanoid.body.male` -> male). */
const bodyFigure = (key: string) => {
  const figure = key.split(".").pop()!;
  if (!Object.hasOwn(HUMANOID_FIGURE_SPHERES, figure)) throw new Error(`no figure sphere for '${key}'`);
  return figure as keyof typeof HUMANOID_FIGURE_SPHERES;
};
export const BODY_LODS_SCHEMA = "humanoid-body-lods-v1";
/** The body release's file of chains: `<release>.lods.json`. */
export const bodyLodsFile = (release: string) => `${release}.lods.json`;

/**
 * Levels for a generic body's per-entry downloads in `dir` (scripts/pack-downloads.ts wrote them): for each variant of
 * `key` (`<key>.<variant>.gltf` and its meshopt-compressed .bin), `<key>.<variant>.lods.gltf` reading that same .bin
 * for its vertex data and `<key>.<variant>.lods.bin` for its indices, and `<release>.lods.json` with every variant's
 * measured chain and its triangles per body region and level. LOD0's files are only read.
 */
export async function addBodyLevels({ dir, key, release, workspace, log = () => {} }: {
  dir: string; key: string; release: string; workspace: string; log?: (line: string) => void;
}) {
  await simplifierReady();
  const figure = bodyFigure(key), sphere = HUMANOID_FIGURE_SPHERES[figure];
  const io = humanoidIo();
  const variants = (await readdir(dir)).flatMap((name) => {
    const match = name.startsWith(`${key}.`) && name.endsWith(".gltf") ? name.slice(key.length + 1, -".gltf".length) : undefined;
    return match && !match.endsWith(`.${HUMANOID_LOD_SUFFIX}`) && !match.startsWith("clips") ? [match] : [];
  }).sort();
  if (!variants.includes("default")) throw new Error(`${dir} has no ${key}.default.gltf`);
  const sockets = JSON.parse(await readFile(path.join(dir, `${key}.default.humanoid-sockets.json`), "utf8")) as { sockets: { joint: string }[] };
  const socketJoints = [...new Set(sockets.sockets.map(({ joint }) => joint))].sort();
  const out: Json = { schema: BODY_LODS_SCHEMA, key, lodPolicy: HUMANOID_LOD_POLICY, variants: {} };
  for (const variant of variants) {
    const file = path.join(dir, `${key}.${variant}.gltf`);
    const document = await io.read(file);
    const bounds = restBounds(document);
    const measuredSphere = Math.hypot(...[0, 1, 2].map((k) => bounds.max[k]! - bounds.min[k]!)) / 2;
    if (Math.abs(measuredSphere - sphere.radius) > 0.01) throw new Error(`${key}.${variant}: its rest sphere (${measuredSphere.toFixed(4)} m) is not HUMANOID_FIGURE_SPHERES.${figure} (${sphere.radius} m); update it`);
    log(`${key}.${variant}: index-only levels over LOD0 (scripts/humanoid-lods.ts)`);
    const built = humanoidPieceLevels(document);
    const piece = await measureHumanoidPiece(document, built, { variant, figureSphere: sphere, sockets: socketJoints, workspace: path.join(workspace, `${key}.${variant}`), assetId: `${key}.${variant}` });
    const levelsName = `${key}.${humanoidLevelsVariant(variant)}`;
    const lod0Json = JSON.parse(await readFile(file, "utf8")) as Json;
    const levels = indexOnlyLevelsGltf(lod0Json, built.levels, { uri: `${levelsName}.bin` });
    await writeFile(path.join(dir, `${levelsName}.bin`), levels.bin);
    await writeFile(path.join(dir, `${levelsName}.gltf`), `${JSON.stringify(levels.json)}\n`);
    out.variants[variant] = { levels: `${levelsName}.gltf`, ...pieceLodFields(piece), regions: built.meshTriangles };
    log(`${key}.${variant}: ${[built.lod0, ...built.levels.map((level) => level.triangles)].join(" / ")} triangles`);
  }
  await writeFile(path.join(dir, bodyLodsFile(release)), `${JSON.stringify(out, null, 2)}\n`);
  return out;
}


/** A body's rest surface (its `body.*` region meshes): what a garment's standoff is measured from. */
export type BodySurface = { positions: Float32Array; indices: Uint32Array };

/** The rest surface of a document's body regions (skinned mesh nodes named `body.<region>`). */
export function bodySurface(document: Document): BodySurface {
  const rest = worldMatrices(document), positions: number[] = [], indices: number[] = [];
  for (const node of skinnedMeshNodes(document)) {
    if (!node.getName().startsWith("body.")) continue;
    for (const primitive of node.getMesh()!.listPrimitives()) {
      const base = positions.length / 3;
      for (const value of skinnedPositions(node, primitive, rest)) positions.push(value);
      const list = primitive.getIndices()?.getArray() ?? Uint32Array.from({ length: primitive.getAttribute("POSITION")!.getCount() }, (_x, i) => i);
      for (const index of list) indices.push(base + index);
    }
  }
  if (!indices.length) throw new Error("the body has no body.* region meshes");
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

/** The squared distance from p to triangle abc (Ericson, Real-Time Collision Detection 5.1.5). */
function pointTriangleDistanceSquared(p: Vec3, a: Vec3, b: Vec3, c: Vec3): number {
  const sub = (u: Vec3, v: Vec3): Vec3 => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
  const dot = (u: Vec3, v: Vec3) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const at = (q: Vec3) => { const d = sub(p, q); return dot(d, d); };
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return at(a);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return at(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return at([a[0] + ab[0] * v, a[1] + ab[1] * v, a[2] + ab[2] * v]); }
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return at(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return at([a[0] + ac[0] * w, a[1] + ac[1] * w, a[2] + ac[2] * w]); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return at([b[0] + (c[0] - b[0]) * w, b[1] + (c[1] - b[1]) * w, b[2] + (c[2] - b[2]) * w]);
  }
  const denominator = 1 / (va + vb + vc), v = vb * denominator, w = vc * denominator;
  return at([a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w]);
}

/**
 * The share of a piece's rest LOD0 vertices farther than `limitM` from the body surface: what of the piece would still
 * show beside the body if it were gone (a uniform grid of `limitM` cells over the body's triangles).
 */
export function standoffBeyond(document: Document, body: BodySurface, limitM: number): number {
  const cell = (value: number) => Math.floor(value / limitM);
  const grid = new Map<string, number[]>();
  const vertex = (index: number): Vec3 => [body.positions[index * 3]!, body.positions[index * 3 + 1]!, body.positions[index * 3 + 2]!];
  for (let t = 0; t < body.indices.length; t += 3) {
    const corners = [vertex(body.indices[t]!), vertex(body.indices[t + 1]!), vertex(body.indices[t + 2]!)];
    const low = [0, 1, 2].map((k) => cell(Math.min(...corners.map((corner) => corner[k]!)))), high = [0, 1, 2].map((k) => cell(Math.max(...corners.map((corner) => corner[k]!))));
    for (let x = low[0]!; x <= high[0]!; x += 1) for (let y = low[1]!; y <= high[1]!; y += 1) for (let z = low[2]!; z <= high[2]!; z += 1) {
      const key = `${x},${y},${z}`;
      (grid.get(key) ?? grid.set(key, []).get(key)!).push(t);
    }
  }
  const rest = worldMatrices(document);
  let total = 0, beyond = 0;
  for (const node of skinnedMeshNodes(document)) for (const primitive of node.getMesh()!.listPrimitives()) {
    const positions = skinnedPositions(node, primitive, rest);
    for (let i = 0; i < positions.length; i += 3) {
      const p: Vec3 = [positions[i]!, positions[i + 1]!, positions[i + 2]!];
      const [cx, cy, cz] = [cell(p[0]), cell(p[1]), cell(p[2])];
      let near = false;
      for (let x = cx - 1; x <= cx + 1 && !near; x += 1) for (let y = cy - 1; y <= cy + 1 && !near; y += 1) for (let z = cz - 1; z <= cz + 1 && !near; z += 1) {
        for (const t of grid.get(`${x},${y},${z}`) ?? []) {
          if (pointTriangleDistanceSquared(p, vertex(body.indices[t]!), vertex(body.indices[t + 1]!), vertex(body.indices[t + 2]!)) <= limitM * limitM) { near = true; break; }
        }
      }
      total += 1;
      if (!near) beyond += 1;
    }
  }
  return total ? beyond / total : 0;
}

/** One pixel's size where a level starts, on the high tier's 1080 rows at the policy's reference FOV (metres). */
export const pixelAtSwitch = (level: LodLevelName) => {
  const index = HUMANOID_LOD_LEVELS.findIndex((entry) => entry.level === level);
  return (2 * HUMANOID_LOD_DISTANCES[index]! * Math.tan((KIT_LOD_CHAIN_FOV_Y / 2) * Math.PI / 180)) / LOD_TIERS.high.resolution[1];
};

/**
 * Whether a garment variant is dropped from lod4 on (HUMANOID_DROP_PIXELS): it hides no body region and at most a tenth
 * of its vertices stand further than that from the body where lod4 starts. Returns the measured share either way.
 */
export function garmentDrop(document: Document, { hides, body }: { hides: readonly string[]; body: BodySurface }) {
  const limitM = HUMANOID_DROP_PIXELS * pixelAtSwitch("lod4");
  const beyond = standoffBeyond(document, body, limitM);
  return { dropFrom: !hides.length && beyond <= 0.1 ? "lod4" as const : undefined, beyond: +beyond.toFixed(4), limitM: +limitM.toFixed(4) };
}

/**
 * One garment variant's levels (the shipped LOD0 GLB and its document): the measured chain over its figure's sphere
 * and the levels GLB, LOD0's JSON and buffer with the level index views after it, which the bundle exports as the
 * `<figure>.lods` entry sharing LOD0's vertex resource (asset-bundle-gltf.ts `levelsOf`). `hides` and `body` (the
 * figure's rest surface) decide whether it is dropped from lod4 on (garmentDrop).
 */
export async function garmentLevels(lod0Glb: Uint8Array, document: Document, { figure, assetId, workspace, hides, body }: {
  figure: keyof typeof HUMANOID_FIGURE_SPHERES; assetId: string; workspace: string; hides: readonly string[]; body: BodySurface;
}) {
  await simplifierReady();
  const { dropFrom, beyond, limitM } = garmentDrop(document, { hides, body });
  const built = humanoidPieceLevels(document, { dropFrom });
  const piece = await measureHumanoidPiece(document, built, { variant: figure, figureSphere: HUMANOID_FIGURE_SPHERES[figure], sockets: [], workspace, assetId });
  return { piece: { ...piece, drop: { beyond, limitM } }, glb: indexOnlyLevelsGlb(lod0Glb, built.levels) };
}

/** Example outfits of review/humanoid-clothing/examples.json reported and reviewed as dressed figures (#995). */
export const LOD_REPORT_COMPOSITIONS = [
  { id: "ranger", label: "Ranger", figure: "male" },
  { id: "class.warden", label: "Warden in plate", figure: "male" },
  { id: "resident.farmer", label: "Townsperson (Greyhaven's farmer)", figure: "male" },
  { id: "resident.watch", label: "Townsperson (Greyhaven's watch)", figure: "male" },
  { id: "resident.smith", label: "Townsperson (Greyhaven's smith)", figure: "male" },
] as const;
