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
import { Document, Node, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { cloneDocument, compactPrimitive } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier, type SimplifierFlags } from "meshoptimizer";
import silhouettePose from "../assets/descriptors/humanoid.silhouette-pose.json";
import { indexOnlyLevelsGlb, indexOnlyLevelsGltf, type IndexOnlyLevel } from "../src/gltf-index-levels.js";
import { checkLodChain, checkLodChainDocuments, KIT_LOD_CHAIN_FOV_Y, KIT_LOD_POLICY, LOD_TIERS, lodChain, skinnedProxyTriangleLimit, type LodChain, type LodLevelName, type SkinnedProxyDensity } from "../src/kit-lod-policy.js";
import { measureLodSilhouettes } from "../src/kit-lod-silhouette.js";
import { outlineEvidence } from "./humanoid-lod-outline.ts";
import { readFloats, simplifierReady, skinnedPositions, worldMatrices } from "./skinned-lod.ts";

type Json = Record<string, any>;
type Vec3 = [number, number, number];

/**
 * A surface-based floor for the dressed figure's far levels (#1026), calibrated at the Ranger's 40 m switch.
 * The skinned proxy uses half this density. Each piece estimates its visible contribution independently, so
 * hidden body regions and dropped garments contribute no triangles and heavily layered outfits can cost more.
 */
export const HUMANOID_LOD4_TRIANGLES_PER_M2 = 145;
export const HUMANOID_LOD_LEVELS = [
  { level: "lod1", share: 0.5 }, { level: "lod2", share: 0.249 }, { level: "lod3", share: 0.122 },
  { level: "lod4", perM2: HUMANOID_LOD4_TRIANGLES_PER_M2 },
  { level: "impostor", perM2: HUMANOID_LOD4_TRIANGLES_PER_M2 / 2 },
] as const satisfies readonly ({ level: LodLevelName; share: number } | { level: LodLevelName; perM2: number })[];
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
export const HUMANOID_DROP_PIXELS = 0.8;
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

type Prim = { mesh: number; primitive: number; lod0: Uint32Array; positions: Float32Array; outlinePositions: Float32Array; attributes: Float32Array; weights: number[]; nearWeights: number[]; farWeights: number[]; areaM2: number };
export type LevelReport = { level: LodLevelName; triangles: number; errorM: number; borders: "locked" | "free" | "dropped" };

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
export type PieceLevels = { lod0: number; density: SkinnedProxyDensity; levels: (IndexOnlyLevel & LevelReport)[]; meshTriangles: Record<string, number[]> };

/** What the simplifier weighs for each primitive of every skinned mesh node. */
function primitives(document: Document, figure?: keyof typeof silhouettePose.poses): Prim[] {
  const rest = worldMatrices(document), poses = bentPoses(document);
  const outlinePose = figure ? worldMatrices(document, new Map(Object.entries(silhouettePose.poses[figure].joints))) : rest;
  const meshes = document.getRoot().listMeshes();
  const seen = new Set<number>();
  return skinnedMeshNodes(document).flatMap((node) => {
    const mesh = meshes.indexOf(node.getMesh()!);
    if (seen.has(mesh)) return [];
    seen.add(mesh);
    return node.getMesh()!.listPrimitives().map((primitive, index) => {
      const positions = skinnedPositions(node, primitive, rest);
      const outlinePositions = outlinePose === rest ? positions : skinnedPositions(node, primitive, outlinePose);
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
        ...posed.map((data) => ({ data, size: 3, weight: WEIGHTS.pose, near: 1, far: 0.25 })),
        ...morphed.map((data) => ({ data, size: 3, weight: WEIGHTS.morph, near: 1, far: 0.35 })),
        ...(normal ? [{ data: readFloats(normal), size: 3, weight: WEIGHTS.normal, near: 0.025, far: 0 }] : []),
        ...(uv ? [{ data: readFloats(uv), size: 2, weight: WEIGHTS.uv, near: 0.005, far: 0 }] : []),
      ];
      const stride = streams.reduce((sum, stream) => sum + stream.size, 0), attributes = new Float32Array(count * stride);
      for (let v = 0; v < count; v += 1) {
        let offset = v * stride;
        for (const stream of streams) for (let k = 0; k < stream.size; k += 1) attributes[offset++] = stream.data[v * stream.size + k]!;
      }
      const indices = primitive.getIndices();
      const lod0 = indices ? Uint32Array.from(indices.getArray()!) : Uint32Array.from({ length: count }, (_x, i) => i);
      const weights = (key: "weight" | "near" | "far") => streams.flatMap((stream) => new Array(stream.size).fill(stream[key]));
      return { mesh, primitive: index, lod0, positions, outlinePositions, attributes, weights: weights("weight"), nearWeights: weights("near"),
        farWeights: weights("far"), areaM2: surfaceArea(positions, lod0) };
    });
  });
}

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

/** Locks for every vertex that joints matching `joints` move more than any others do. */
function jointLocks(document: Document, prim: Prim, joints: RegExp): Uint8Array {
  const mesh = document.getRoot().listMeshes()[prim.mesh]!, primitive = mesh.listPrimitives()[prim.primitive]!;
  const skin = document.getRoot().listNodes().find((node) => node.getMesh() === mesh)?.getSkin();
  const lock = new Uint8Array(prim.positions.length / 3), of = primitive.getAttribute("JOINTS_0"), by = primitive.getAttribute("WEIGHTS_0");
  if (!skin || !of || !by) return lock;
  const kept = skin.listJoints().map((joint) => joints.test(joint.getName()));
  for (let v = 0; v < lock.length; v += 1) {
    const weights = by.getElement(v, []) as number[];
    if ((of.getElement(v, []) as number[]).reduce((sum, joint, k) => sum + (kept[joint] ? weights[k]! : 0), 0) > 0.5) lock[v] = 1;
  }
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
 * what joints named by `keepJoints` move (hands, whose knuckles are finer than any error worth allowing), and small loose parts (`keepPartTriangles`, HUMANOID_BUDGET_KEEP_PART_TRIANGLES: buckles, rivets, eyelets) whole. Then each primitive's
 * vertex streams are compacted to the vertices it draws: kept vertices keep their skin weights, normals, UVs and morph
 * offsets, so the rig, sockets, clips and morphs work as before. A piece within its budget is left as it is; a piece
 * the error ceiling (HUMANOID_BUDGET_MAX_ERROR) stops above its budget ends there, and its recipe has to give up more.
 */
export async function budgetPiece(document: Document, budget: number, { keepPartTriangles = HUMANOID_BUDGET_KEEP_PART_TRIANGLES, keepJoints }: { keepPartTriangles?: number; keepJoints?: RegExp } = {}): Promise<PieceBudget> {
  await simplifierReady();
  const prims = primitives(document);
  const authored = prims.reduce((sum, prim) => sum + prim.lod0.length / 3, 0);
  if (authored <= budget) return { budget, authored, triangles: authored, errorM: 0 };
  const locks = prims.map((prim) => {
    const lock = smallPartLocks(prim.lod0, prim.positions, keepPartTriangles);
    if (keepJoints) jointLocks(document, prim, keepJoints).forEach((kept, v) => { if (kept) lock[v] = 1; });
    return lock;
  });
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

type SimplifiedPrimitive = ReturnType<typeof simplify>;
const trianglesIn = (results: readonly SimplifiedPrimitive[]) => results.reduce((sum, result) => sum + result.indices.length / 3, 0);
const emptyPrimitive = (): SimplifiedPrimitive => ({ indices: new Uint32Array(0), errorM: 0 });

/** Give the finest simplified mesh's outer edge priority in front, three-quarter and side views. */
function outlinePriorities(prim: Prim): Uint8Array {
  const vertices = new Set(prim.lod0);
  const priorities = new Uint8Array(prim.positions.length / 3);
  for (const degrees of [0, 25, 90]) {
    const yaw = degrees * Math.PI / 180;
    const cosine = Math.cos(yaw);
    const sine = Math.sin(yaw);
    const slices = new Map<number, { min: number; first: number; max: number; last: number }>();
    for (const vertex of vertices) {
      const offset = vertex * 3;
      const height = Math.floor(prim.positions[offset + 1]! / 0.035);
      const across = prim.positions[offset]! * cosine - prim.positions[offset + 2]! * sine;
      const slice = slices.get(height);
      if (!slice) {
        slices.set(height, { min: across, first: vertex, max: across, last: vertex });
      } else {
        if (across < slice.min) {
          slice.min = across;
          slice.first = vertex;
        }
        if (across > slice.max) {
          slice.max = across;
          slice.last = vertex;
        }
      }
    }
    for (const { first, last } of slices.values()) {
      // meshopt_SimplifyVertex_Priority keeps these vertices where the budget permits.
      priorities[first] = 4;
      priorities[last] = 4;
    }
  }
  return priorities;
}

/**
 * Allocate the near level's triangles by the measured error across a piece, using its own LOD0 as the source.
 * Starting at LOD0 lets each level preserve outlines the previous level had already simplified away.
 */
function nearLevel(prims: readonly Prim[], goal: number, previous: readonly Uint32Array[], level: LodLevelName, posed: boolean) {
  const priorities = prims.map((prim) => level === "lod1" ? outlinePriorities(prim) : null);
  const flags = ["Permissive", "RegularizeLight"] satisfies SimplifierFlags[];
  const fit = (locks: readonly (Uint8Array | null)[], modes: readonly SimplifierFlags[]) => {
    const at = (error: number) => prims.map((prim, index) => simplify(prim, prim.lod0, 1, modes, prim.nearWeights, locks[index]!, error));
    let low = 1e-5, high = 0.5;
    let best = at(high);
    if (trianglesIn(best) > goal) {
      return undefined;
    }
    for (let round = 0; round < 16; round += 1) {
      const error = Math.sqrt(low * high);
      const trial = at(error);
      if (trianglesIn(trial) <= goal) {
        best = trial;
        high = error;
      } else {
        low = error;
      }
    }
    return trianglesIn(best) ? best : undefined;
  };
  const draft = fit(priorities, flags) ?? fit(priorities, [...flags, "Prune"]);
  if (draft && !posed) {
    return draft;
  }
  if (draft) {
    // Use the common idle and the reference review camera to find gaps at the switch scale. Four passes try
    // progressively larger subsets of the current lost contour, keeping the per-piece triangle ceiling strict.
    const index = HUMANOID_LOD_LEVELS.findIndex((entry) => entry.level === level);
    const measure = outlineEvidence(prims.map((prim) => ({ positions: prim.outlinePositions, indices: prim.lod0 })), {
      distance: toBrowserDistance(HUMANOID_LOD_DISTANCES[index]!),
      fov: BROWSER_FOV_Y, yaw: 25 * Math.PI / 180, pitch: 0.12, aimHeight: 0.39,
    });
    let best = draft;
    let assessment = measure(best.map((result) => result.indices));
    for (let round = 0; round < 4; round += 1) {
      const vertices = assessment.votes.flatMap((votes, part) => Array.from(votes, (vote, vertex) => ({ part, vertex, vote })))
        .filter(({ vote }) => vote > 0).sort((a, b) => b.vote - a.vote);
      if (!vertices.length) {
        break;
      }
      for (const fraction of [0.05, 0.15, 0.25, 0.35, 0.45, 0.55]) {
        const locks = prims.map((prim, index) => priorities[index]?.slice() ?? new Uint8Array(prim.positions.length / 3));
        for (const { part, vertex } of vertices.slice(0, Math.floor(goal * fraction))) {
          locks[part]![vertex] = 1;
        }
        const trial = fit(locks, flags);
        if (!trial) {
          continue;
        }
        const candidate = measure(trial.map((result) => result.indices));
        if (candidate.lost < assessment.lost) {
          best = trial;
          assessment = candidate;
        }
      }
    }
    return best;
  }

  // A connected part may hit a topological limit before reaching the target at a common error.
  const share = goal / previous.reduce((total, indices) => total + indices.length / 3, 0);
  return prims.map((prim, index) => {
    const source = previous[index]!;
    if (source.length === 0) {
      return emptyPrimitive();
    }
    return simplify(prim, source, source.length / 3 * share, ["Permissive", "Prune"], prim.nearWeights);
  });
}

/** Aim at a primitive's surface quota, allowing one triangle for an indivisible edge collapse. */
function farPrimitive(prim: Prim, target: number) {
  let best = { indices: prim.lod0, errorM: 0 };
  for (const flags of [["Permissive", "PreserveFolds"], ["Permissive", "PreserveFolds", "Prune"], ["Permissive", "Prune"]] satisfies SimplifierFlags[][]) {
    const candidate = simplify(prim, prim.lod0, target, flags, prim.farWeights);
    if (candidate.indices.length > 0 && candidate.indices.length < best.indices.length) {
      best = candidate;
    }
    if (best.indices.length / 3 <= target + 1) {
      break;
    }
  }
  return best;
}

function farLevel(prims: readonly Prim[], previous: readonly Uint32Array[], previousTriangles: number, perM2: number) {
  const targets = prims.map((prim, index) => {
    const lod4Target = prim.areaM2 * HUMANOID_LOD4_TRIANGLES_PER_M2;
    if (lod4Target < HUMANOID_MIN_PRIMITIVE_TRIANGLES || previous[index]!.length === 0) {
      return 0;
    }
    return Math.max(HUMANOID_MIN_PRIMITIVE_TRIANGLES, Math.round(prim.areaM2 * perM2));
  });
  const density = targets.reduce((total, target) => total + (target ? target + 1 : 0), 0);
  const limit = skinnedProxyTriangleLimit(previousTriangles, density);
  let scale = 1;
  let results: SimplifiedPrimitive[] = [];
  for (let round = 0; round < 10; round += 1) {
    results = prims.map((prim, index) => targets[index] ? farPrimitive(prim, Math.max(1, Math.floor(targets[index]! * scale))) : emptyPrimitive());
    const triangles = trianglesIn(results);
    if (triangles <= limit) {
      break;
    }
    scale *= Math.max(0.5, limit / triangles * 0.98);
  }
  if (trianglesIn(results) > limit) {
    // At very small quotas the authored topology can block an index-only reduction.
    // The previous level already discarded that topology, so try its index subset.
    results = prims.map((prim, index) => {
      if (!targets[index]) {
        return emptyPrimitive();
      }
      const source = previous[index]!;
      return simplify(prim, source, source.length / 3 * limit / previousTriangles, ["Permissive", "Prune"], prim.farWeights);
    });
  }
  return { density, results };
}

/** The index-only levels of one body or garment variant. A dropped piece stays empty at all later switches. */
export function humanoidPieceLevels(document: Document, { dropFrom, figure }: { dropFrom?: LodLevelName; figure?: keyof typeof silhouettePose.poses } = {}): PieceLevels {
  const prims = primitives(document, figure);
  const lod0 = prims.reduce((sum, prim) => sum + prim.lod0.length / 3, 0);
  const levels: PieceLevels["levels"] = [];
  const density = { lod4: 0, impostor: 0 };
  let previous = prims.map((prim) => prim.lod0), previousTriangles = lod0, dropped = false;
  for (const spec of HUMANOID_LOD_LEVELS) {
    const { level } = spec;
    dropped ||= level === dropFrom;
    let results: SimplifiedPrimitive[];
    const borders: LevelReport["borders"] = dropped ? "dropped" : "free";
    if (dropped) {
      results = prims.map(emptyPrimitive);
    } else if ("share" in spec) {
      const goal = Math.floor(Math.min(lod0 * spec.share, previousTriangles / 2));
      results = nearLevel(prims, goal, previous, level, figure !== undefined);
    } else {
      const far = farLevel(prims, previous, previousTriangles, spec.perM2);
      density[spec.level] = far.density;
      results = far.results;
    }
    const triangles = trianglesIn(results);
    const meshes = new Map<number, Uint32Array[]>();
    prims.forEach((prim, i) => {
      const list = meshes.get(prim.mesh) ?? [];
      list[prim.primitive] = results[i]!.indices;
      meshes.set(prim.mesh, list);
    });
    levels.push({ name: level, meshes, level, triangles, errorM: Math.max(0, ...results.map((result) => result.errorM)), borders });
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
  return { lod0, density, levels, meshTriangles };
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
    for (const [meshIndex, indices] of level.meshes) {
      const mesh = meshes[meshIndex]!;
      mesh.listPrimitives().forEach((primitive, p) => {
        // A primitive the level leaves nothing of is not drawn (src/gltf-index-levels.ts leaves it out).
        if (!indices[p]!.length) { primitive.dispose(); return; }
        const accessor = copy.createAccessor().setType("SCALAR").setArray(new Uint32Array(indices[p]!)).setBuffer(copy.getRoot().listBuffers()[0]!);
        primitive.setIndices(accessor);
      });
      if (mesh.listPrimitives().length === 0) {
        // An empty glTF mesh is invalid and Blender 5.3 treats it as a point cloud. Preserve the node hierarchy.
        for (const parent of mesh.listParents()) {
          if (parent instanceof Node) parent.setMesh(null).setSkin(null).setWeights([]);
        }
        mesh.dispose();
      }
    }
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
  const problems = [...checkLodChain(measuredChain, { impostor: "skinned-proxy", skinnedProxyDensity: built.density }), ...checkLodChainDocuments(measuredChain, documents)];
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
    lods: piece.levels.map(({ level, triangles, errorM, borders }) => ({ level, variant: piece.chain.levels[1]!.variant, scene: level, triangles, errorM: +errorM.toFixed(5), borders,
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
    const built = humanoidPieceLevels(document, { figure });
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
  const built = humanoidPieceLevels(document, { dropFrom, figure });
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
