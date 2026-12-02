#!/usr/bin/env bun
// The Ranger humanoid LOD pilot (#896): a hash-bound production candidate (docs/production-candidates.md) for the
// dressed male Ranger as both mmorpg clients draw it, the generic male body plus the seven Ranger garments of the
// garment library, with deformation-aware, index-only levels (scripts/skinned-lod.ts). See docs/ranger-lod-pilot.md.
//
//   bun scripts/build-ranger-lod-candidate.ts --body <dir> --clothing <dir> [--out review/ranger-lod-pilot]
//
// --body holds the humanoid-body-male release files: humanoid.body.male.default.{gltf,bin}, its tex-*.ktx2, the
// sockets descriptor and humanoid.body.male.clips.{base,strike,bow}.glb. --clothing holds the humanoid-clothing
// release's descriptor.json and its humanoid-clothing.kit.tar extracted into kit/. No Blender runs here.
//
// Incremental: when the output directory already holds a candidate that verifies and was built from the same source
// bytes, profile, configuration, recipes and processor versions, nothing is rebuilt.
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { type Document, NodeIO, type Node, type Primitive, PropertyType } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { copyToDocument, dedup, prune, unpartition } from "@gltf-transform/functions";
import { MeshoptDecoder } from "meshoptimizer";
import { canonicalJson, stablePrettyJson } from "../src/canonical.js";
import { sha256Bytes } from "../src/hash.js";
import { composeProcessingProfile, processingProfileSha256 } from "../src/processing-profiles.js";
import {
  PRODUCTION_CANDIDATE_FILE,
  hashRepositoryFiles,
  productionCandidateInput,
  verifyProductionCandidate,
  writeProductionCandidate,
  type ProductionCandidateInput,
} from "../src/production-candidate.js";
import {
  type LevelResult,
  type Mat4,
  readFloats,
  sampleClip,
  simplifierReady,
  type SimplifyInput,
  simplifyIndexOnly,
  skinnedPositions,
  weldLossless,
  worldMatrices,
} from "./skinned-lod.js";

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, "..");
const RECIPES = ["scripts/build-ranger-lod-candidate.ts", "scripts/skinned-lod.ts"];
const LOGICAL_ASSET_ID = "humanoid.ranger.male.dressed";
const FACETS = ["skinned", "modular-equipment"];
const GARMENTS = ["hood", "tunic", "pauldron", "bracers", "belts", "trousers", "boots"];
/** The browser's vertical field of view and the 1080p frame the pixel errors are measured against. */
export const CAMERA = { fovDegrees: 50, heightPx: 1080, nearM: 3.5 };

/**
 * Everything that decides the output besides the source bytes. It is the candidate's `profile.config`, so a change
 * here is a new candidate. Error caps are absolute (metres) and include the pose and morph attributes: about one
 * pixel at the level's switch distance on the 50° camera.
 */
export const CONFIG = {
  camera: CAMERA,
  levels: [
    { level: 1, ratio: 0.5, switchDistanceM: 15, maxErrorPx: 1 },
    { level: 2, ratio: 0.2, switchDistanceM: 35, maxErrorPx: 1 },
  ],
  poses: [
    { id: "idle", clip: "Idle_Loop", timeSeconds: 0.625 },
    { id: "walk", clip: "Walk_Loop", timeSeconds: 0.3333 },
    { id: "run", clip: "Run_Fwd_Loop", timeSeconds: 0.15 },
    { id: "strike", clip: "Sword_Regular_A", timeSeconds: 0.25 },
    { id: "contact", clip: "Sword_Regular_A", timeSeconds: 0.4167 },
    { id: "bow-aim", clip: "Bow_Aim_Loop", timeSeconds: 1.25 },
  ],
  attributeWeights: { pose: 1, morph: 1, normal: 0.5, uv: 0.5, color: 0.5 },
  /** Morph targets the simplifier weighs, per primitive: the strongest few by largest displacement. */
  morphAttributes: 2,
  /**
   * Fittings: the metal studs, rivets, buckles and plates. Their open borders are decoration, not hems or region cuts
   * that must stay stitched to a neighbouring part, so they may move; and a stud too small to collapse may go whole
   * (meshoptimizer's Prune) when that stays within the level's error cap. Every other part keeps its borders locked.
   */
  fittingMaterials: ["metal"],
  waivers: {},
};

type Args = { body: string; clothing: string; out: string; force: boolean };

function parseArgs(argv: string[]): Args {
  const args: Partial<Args> = { out: path.join(REPOSITORY_ROOT, "review", "ranger-lod-pilot"), force: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--force") args.force = true;
    else if (flag === "--body" || flag === "--clothing" || flag === "--out") args[flag.slice(2) as "body"] = path.resolve(argv[++i]!);
    else throw new Error(`unknown argument '${flag}'`);
  }
  if (!args.body || !args.clothing) throw new Error("usage: build-ranger-lod-candidate.ts --body <dir> --clothing <dir> [--out <dir>] [--force]");
  return args as Args;
}

function pixelSizeM(distanceM: number) {
  return (2 * distanceM * Math.tan((CAMERA.fovDegrees * Math.PI) / 360)) / CAMERA.heightPx;
}

const round = (value: number, digits = 6) => Number(value.toFixed(digits));

async function packageVersion(name: string) {
  return JSON.parse(await readFile(path.join(REPOSITORY_ROOT, "node_modules", name, "package.json"), "utf8")).version as string;
}

type Source = { role: string; file: string };

async function sources(args: Args, garmentFiles: { garment: string; gltf: string; buffers: string[] }[], textures: string[]) {
  const body = (name: string) => path.join(args.body, name);
  const list: Source[] = [
    { role: "body-gltf", file: body("humanoid.body.male.default.gltf") },
    { role: "body-buffer", file: body("humanoid.body.male.default.bin") },
    ...textures.map((name) => ({ role: "body-texture", file: body(name) })),
    { role: "body-sockets", file: body("humanoid.body.male.default.humanoid-sockets.json") },
    ...["base", "strike", "bow"].map((name) => ({ role: "clip-library", file: body(`humanoid.body.male.clips.${name}.glb`) })),
    { role: "garment-descriptor", file: path.join(args.clothing, "descriptor.json") },
    ...garmentFiles.flatMap(({ gltf, buffers }) => [
      { role: "garment-gltf", file: gltf },
      ...buffers.map((file) => ({ role: "garment-buffer", file })),
    ]),
  ];
  const hashed = [];
  for (const source of list) {
    const bytes = await readFile(source.file);
    const extension = path.extname(source.file);
    const mediaType = extension === ".gltf" ? "model/gltf+json" : extension === ".glb" ? "model/gltf-binary"
      : extension === ".json" ? "application/json" : extension === ".ktx2" ? "image/ktx2" : "application/octet-stream";
    hashed.push({ role: source.role, sha256: sha256Bytes(bytes), mediaType });
  }
  return hashed;
}

/** Dressed figure: the body document with each garment's mesh copied in and its skin rebound to the body's joints. */
async function dress(io: NodeIO, args: Args, descriptor: any) {
  const body = await io.read(path.join(args.body, "humanoid.body.male.default.gltf"));
  const bodyRoot = body.getRoot();
  const bodyWorld = worldMatrices(body);
  const jointsByName = new Map(bodyRoot.listNodes().map((node) => [node.getName(), node]));
  const scene = bodyRoot.listScenes()[0]!;
  const hidden = new Set<string>();
  const garments: { garment: string; node: string; hides: string[]; triangles: number; maxJointOffsetM: number }[] = [];
  for (const garment of GARMENTS) {
    const entry = descriptor.meshes.find((mesh: any) => mesh.id === `ranger.${garment}`);
    const variant = entry?.variants.find((item: any) => item.variant === "male");
    if (!variant) throw new Error(`the garment descriptor has no male ranger.${garment}`);
    for (const region of variant.hides) hidden.add(region);
    const source = await io.read(path.join(args.clothing, "kit", "scenes", `humanoid-clothing.ranger.${garment}`, "male.gltf"));
    // A garment is every mesh node its descriptor variant lists (the tunic is arms plus body, the belts two belts).
    const meshNodes = (variant.nodes as string[]).map((name) => {
      const node = source.getRoot().listNodes().find((candidate) => candidate.getName() === name && candidate.getMesh() && candidate.getSkin());
      if (!node) throw new Error(`ranger.${garment} has no skinned mesh node '${name}'`);
      return node;
    });
    const triangles = meshNodes.flatMap((node) => node.getMesh()!.listPrimitives()).reduce((sum, primitive) => sum + primitive.getIndices()!.getCount() / 3, 0);
    if (triangles !== variant.triangles) throw new Error(`ranger.${garment} has ${triangles} triangles; its descriptor says ${variant.triangles}`);
    const sourceSkin = meshNodes[0]!.getSkin()!;
    if (meshNodes.some((node) => node.getSkin() !== sourceSkin)) throw new Error(`ranger.${garment}'s meshes do not share one skin`);
    const sourceWorld = worldMatrices(source);
    // The garment is fitted on the same rig at rest: rebinding is exact only when its joints sit where the body's do.
    let maxJointOffsetM = 0;
    const joints = sourceSkin.listJoints().map((joint) => {
      const target = jointsByName.get(joint.getName());
      if (!target) throw new Error(`ranger.${garment} joint '${joint.getName()}' is not on the body's rig`);
      const a = sourceWorld.get(joint)!, b = bodyWorld.get(target)!;
      for (let k = 0; k < 16; k += 1) maxJointOffsetM = Math.max(maxJointOffsetM, Math.abs(a[k]! - b[k]!));
      return target;
    });
    if (maxJointOffsetM > 1e-4) throw new Error(`ranger.${garment}'s rest joints differ from the body's by ${maxJointOffsetM}`);
    const map = copyToDocument(body, source, [...meshNodes.map((node) => node.getMesh()!), sourceSkin.getInverseBindMatrices()!]);
    const skin = body.createSkin(`ranger.${garment}`).setInverseBindMatrices(map.get(sourceSkin.getInverseBindMatrices()!) as any);
    for (const joint of joints) skin.addJoint(joint);
    if (sourceSkin.getSkeleton()) skin.setSkeleton(jointsByName.get(sourceSkin.getSkeleton()!.getName()) ?? null);
    for (const node of meshNodes) {
      const name = `ranger.${garment}/${node.getName()}`;
      const mesh = (map.get(node.getMesh()!) as any).setName(name);
      scene.addChild(body.createNode(name).setMesh(mesh).setSkin(skin));
    }
    garments.push({ garment: `ranger.${garment}`, node: meshNodes.map((node) => node.getName()).join("+"), hides: [...variant.hides].sort(), triangles: variant.triangles, maxJointOffsetM });
  }
  for (const node of bodyRoot.listNodes()) {
    if (node.getMesh() && hidden.has(node.getName())) {
      node.getSkin()?.dispose();
      node.getMesh()!.dispose();
      node.dispose();
    }
  }
  // One opaque material per garment zone across garments, one buffer, and no meshopt stream: the candidate's GLBs
  // stay readable without a decoder; quantised attributes and the KTX2 textures keep their exact source bytes.
  await body.transform(dedup({ propertyTypes: [PropertyType.MATERIAL] }), prune({ keepAttributes: true, keepIndices: true, keepLeaves: true }), unpartition());
  for (const extension of bodyRoot.listExtensionsUsed()) if (extension.extensionName === "EXT_meshopt_compression") extension.dispose();
  for (const buffer of bodyRoot.listBuffers()) buffer.setURI("");
  return { document: body, hidden: [...hidden].sort(), garments };
}

/** Mesh nodes in a stable order: body parts first as the body lists them, then the garments in GARMENTS order. */
function meshNodes(document: Document) {
  return document.getRoot().listNodes().filter((node) => node.getMesh() && node.getSkin());
}

/** Distance from each point to the nearest triangle, over a uniform grid (metres; capped at `cap`). */
function surfaceDistances(points: Float32Array, pointIds: Uint32Array, positions: Float32Array, indices: Uint32Array, cap: number) {
  const cell = cap;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  for (let t = 0; t < indices.length; t += 3) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let c = 0; c < 3; c += 1) for (let k = 0; k < 3; k += 1) {
      const value = positions[indices[t + c]! * 3 + k]!;
      lo[k] = Math.min(lo[k]!, value);
      hi[k] = Math.max(hi[k]!, value);
    }
    for (let x = Math.floor(lo[0]! / cell); x <= Math.floor(hi[0]! / cell); x += 1)
      for (let y = Math.floor(lo[1]! / cell); y <= Math.floor(hi[1]! / cell); y += 1)
        for (let z = Math.floor(lo[2]! / cell); z <= Math.floor(hi[2]! / cell); z += 1) {
          const list = grid.get(key(x, y, z)) ?? [];
          list.push(t);
          grid.set(key(x, y, z), list);
        }
  }
  const out = new Float64Array(pointIds.length);
  const p = [0, 0, 0];
  for (let i = 0; i < pointIds.length; i += 1) {
    const id = pointIds[i]!;
    p[0] = points[id * 3]!;
    p[1] = points[id * 3 + 1]!;
    p[2] = points[id * 3 + 2]!;
    let best = cap;
    const cx = Math.floor(p[0] / cell), cy = Math.floor(p[1] / cell), cz = Math.floor(p[2] / cell);
    for (let x = cx - 1; x <= cx + 1; x += 1) for (let y = cy - 1; y <= cy + 1; y += 1) for (let z = cz - 1; z <= cz + 1; z += 1) {
      for (const t of grid.get(key(x, y, z)) ?? []) {
        best = Math.min(best, pointTriangle(p, positions, indices[t]!, indices[t + 1]!, indices[t + 2]!));
      }
    }
    out[i] = best;
  }
  return out;
}

function pointTriangle(p: number[], v: Float32Array, ia: number, ib: number, ic: number) {
  const a = [v[ia * 3]!, v[ia * 3 + 1]!, v[ia * 3 + 2]!], b = [v[ib * 3]!, v[ib * 3 + 1]!, v[ib * 3 + 2]!], c = [v[ic * 3]!, v[ic * 3 + 1]!, v[ic * 3 + 2]!];
  const sub = (x: number[], y: number[]) => [x[0]! - y[0]!, x[1]! - y[1]!, x[2]! - y[2]!];
  const dot = (x: number[], y: number[]) => x[0]! * y[0]! + x[1]! * y[1]! + x[2]! * y[2]!;
  // Ericson, Real-Time Collision Detection 5.1.5: closest point on a triangle.
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  const at = (q: number[]) => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!);
  if (d1 <= 0 && d2 <= 0) return at(a);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return at(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const u = d1 / (d1 - d3); return at([a[0]! + u * ab[0]!, a[1]! + u * ab[1]!, a[2]! + u * ab[2]!]); }
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return at(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const u = d2 / (d2 - d6); return at([a[0]! + u * ac[0]!, a[1]! + u * ac[1]!, a[2]! + u * ac[2]!]); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const u = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return at([b[0]! + u * (c[0]! - b[0]!), b[1]! + u * (c[1]! - b[1]!), b[2]! + u * (c[2]! - b[2]!)]);
  }
  const denom = 1 / (va + vb + vc), v2 = vb * denom, w2 = vc * denom;
  return at([a[0]! + ab[0]! * v2 + ac[0]! * w2, a[1]! + ab[1]! * v2 + ac[1]! * w2, a[2]! + ab[2]! * v2 + ac[2]! * w2]);
}

function strongestTargets(primitive: Primitive, count: number) {
  const scored = primitive.listTargets().map((target, index) => {
    const delta = target.getAttribute("POSITION");
    let max = 0;
    if (delta) {
      const d = [0, 0, 0];
      for (let i = 0; i < delta.getCount(); i += 1) { delta.getElement(i, d); max = Math.max(max, Math.hypot(d[0]!, d[1]!, d[2]!)); }
    }
    return { index, max };
  });
  return scored.sort((a, b) => b.max - a.max || a.index - b.index).slice(0, count).filter((entry) => entry.max > 0);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await MeshoptDecoder.ready;
  await simplifierReady();
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
  const descriptor = JSON.parse(await readFile(path.join(args.clothing, "descriptor.json"), "utf8"));
  const bodyGltf = JSON.parse(await readFile(path.join(args.body, "humanoid.body.male.default.gltf"), "utf8"));
  const textures: string[] = (bodyGltf.images ?? []).map((image: any) => image.uri).sort();
  const garmentFiles = [];
  for (const garment of GARMENTS) {
    const gltf = path.join(args.clothing, "kit", "scenes", `humanoid-clothing.ranger.${garment}`, "male.gltf");
    const json = JSON.parse(await readFile(gltf, "utf8"));
    garmentFiles.push({ garment, gltf, buffers: json.buffers.map((buffer: any) => path.resolve(path.dirname(gltf), buffer.uri)) });
  }
  const sourceList = await sources(args, garmentFiles, textures);
  const recipes = await hashRepositoryFiles(REPOSITORY_ROOT, RECIPES);
  const processors = [
    { id: "gltf-transform", version: await packageVersion("@gltf-transform/core") },
    { id: "meshoptimizer", version: await packageVersion("meshoptimizer") },
  ];
  const profile = composeProcessingProfile(FACETS as never);

  // Incremental: an existing candidate built from the same inputs by the same processor is kept as it is.
  if (!args.force) {
    const existing = await readFile(path.join(args.out, PRODUCTION_CANDIDATE_FILE), "utf8").then(JSON.parse).catch(() => null);
    if (existing) {
      const identity = (value: any) => canonicalJson({ sources: value.sources, recipes: value.recipes, processors: value.producer?.processors, profile: value.profile?.sha256, config: value.profile?.config });
      const current = { sources: sourceList, recipes, producer: { processors }, profile: { sha256: processingProfileSha256(profile), config: CONFIG } };
      if (identity(existing) === identity(JSON.parse(canonicalJson(current)))) {
        const verified = await verifyProductionCandidate(args.out, { repositoryRoot: REPOSITORY_ROOT }).catch((error: Error) => error);
        if (!(verified instanceof Error)) {
          console.log(JSON.stringify({ status: "unchanged", candidate: path.relative(REPOSITORY_ROOT, args.out), manifestSha256: verified.manifestSha256 }));
          return;
        }
        console.error(`existing candidate does not verify (${verified.message}); rebuilding`);
      }
    }
  }

  const started = performance.now();
  const { document, hidden, garments } = await dress(io, args, descriptor);
  const welds = await weldLossless(document);

  // Joint world matrices of the rest pose and every sampled gameplay pose, from the body's own clip libraries.
  const clips = new Map<string, import("@gltf-transform/core").Animation>();
  for (const name of ["base", "strike", "bow"]) {
    const library = await io.read(path.join(args.body, `humanoid.body.male.clips.${name}.glb`));
    for (const animation of library.getRoot().listAnimations()) clips.set(animation.getName(), animation);
  }
  const rest = worldMatrices(document);
  const poses: { id: string; world: Map<Node, Mat4> }[] = CONFIG.poses.map((pose) => {
    const animation = clips.get(pose.clip);
    if (!animation) throw new Error(`no clip '${pose.clip}' in the body's clip libraries`);
    return { id: pose.id, world: worldMatrices(document, sampleClip(animation, pose.timeSeconds)) };
  });

  type Part = { node: Node; primitive: Primitive; index: number; restPositions: Float32Array; posed: Float32Array[]; lod0: Uint32Array; input: SimplifyInput; levels: LevelResult[]; welded: { before: number; after: number } };
  const parts: Part[] = [];
  const levelScales: number[] = [];
  const weights = CONFIG.attributeWeights;
  for (const node of meshNodes(document)) {
    for (const [index, primitive] of node.getMesh()!.listPrimitives().entries()) {
      const restPositions = skinnedPositions(node, primitive, rest);
      const posed = poses.map((pose) => skinnedPositions(node, primitive, pose.world));
      const morphs = strongestTargets(primitive, CONFIG.morphAttributes).map(({ index: target }) => {
        const morphWeights = primitive.listTargets().map((_, t) => (t === target ? 1 : 0));
        return skinnedPositions(node, primitive, rest, { weights: morphWeights });
      });
      const normals = readFloats(primitive.getAttribute("NORMAL")!);
      const uvs = primitive.getAttribute("TEXCOORD_0") ? readFloats(primitive.getAttribute("TEXCOORD_0")!) : null;
      // Vertex colour carries the garments' zone masks; weighed (RGB) only where it varies within the primitive.
      const colorAccessor = primitive.getAttribute("COLOR_0");
      const rawColors = colorAccessor ? readFloats(colorAccessor) : null;
      const colorStride = colorAccessor?.getElementSize() ?? 0;
      const colorSize = 3;
      const colors = rawColors && rawColors.some((value, i) => value !== rawColors[i % colorStride])
        ? Float32Array.from({ length: (rawColors.length / colorStride) * colorSize }, (_, i) => rawColors[Math.floor(i / colorSize) * colorStride + (i % colorSize)]!)
        : null;
      const streams: { data: Float32Array; size: number; weight: number }[] = [
        ...posed.map((data) => ({ data, size: 3, weight: weights.pose })),
        ...morphs.map((data) => ({ data, size: 3, weight: weights.morph })),
        { data: normals, size: 3, weight: weights.normal },
        ...(uvs ? [{ data: uvs, size: 2, weight: weights.uv }] : []),
        ...(colors ? [{ data: colors, size: colorSize, weight: weights.color }] : []),
      ];
      const stride = streams.reduce((sum, stream) => sum + stream.size, 0);
      if (stride > 32) throw new Error(`${node.getName()} carries ${stride} attribute floats; meshoptimizer weighs at most 32`);
      const count = restPositions.length / 3;
      const attributes = new Float32Array(count * stride);
      const attributeWeights = streams.flatMap((stream) => new Array(stream.size).fill(stream.weight));
      for (let v = 0; v < count; v += 1) {
        let offset = v * stride;
        for (const stream of streams) for (let k = 0; k < stream.size; k += 1) attributes[offset++] = stream.data[v * stream.size + k]!;
      }
      const lod0 = Uint32Array.from(primitive.getIndices()!.getArray()!);
      const weld = welds.get(primitive)!;
      const fittings = CONFIG.fittingMaterials.includes(primitive.getMaterial()?.getName() ?? "");
      parts.push({ node, primitive, index, restPositions, posed, lod0, input: { positions: restPositions, attributes, weights: attributeWeights, lock: null, lockBorder: !fittings, prune: fittings }, levels: [], welded: { before: weld.verticesBefore, after: weld.verticesAfter } });
    }
  }

  // Levels chain (lod2 from lod1), so a level never has more triangles than the one before; each part's error cap is
  // what is left of the level's pixel budget after the previous level's error. The whole figure must reach the
  // level's ratio of LOD0: parts the cap stops keep their detail, and the free parts give up a little more.
  const lod0Total = parts.reduce((sum, part) => sum + part.lod0.length / 3, 0);
  for (const [l, level] of CONFIG.levels.entries()) {
    const capM = level.maxErrorPx * pixelSizeM(level.switchDistanceM);
    const budget = Math.floor(lod0Total * level.ratio);
    let scale = 1, results: LevelResult[] = [];
    for (let attempt = 0; attempt < 40; attempt += 1) {
      results = parts.map((part) => {
        const previous = l === 0 ? part.lod0 : part.levels[l - 1]!.indices;
        const spent = l === 0 ? 0 : part.levels[l - 1]!.errorM;
        const target = (part.lod0.length / 3) * level.ratio * scale;
        let result = simplifyIndexOnly(previous, part.input, Math.min(target, previous.length / 3), Math.max(0, capM - spent));
        // A glTF primitive cannot be empty: a part pruned away entirely keeps its smallest unpruned level instead.
        if (result.triangles === 0) result = simplifyIndexOnly(previous, { ...part.input, prune: false }, Math.min(target, previous.length / 3), Math.max(0, capM - spent));
        return { ...result, errorM: result.errorM + spent };
      });
      if (results.reduce((sum, result) => sum + result.triangles, 0) <= budget) break;
      scale *= 0.97;
    }
    for (const [i, part] of parts.entries()) part.levels.push(results[i]!);
    levelScales.push(round(scale, 4));
  }
  const processingMs = performance.now() - started;

  await rm(args.out, { recursive: true, force: true });
  await mkdir(path.join(args.out, "evidence"), { recursive: true });
  await mkdir(path.join(args.out, "receipts"), { recursive: true });
  const levelFiles = ["lod0.glb", ...CONFIG.levels.map((level) => `lod${level.level}.glb`)];
  const lod0Indices = new Map(parts.map((part) => [part.primitive, part.primitive.getIndices()!]));
  const glbBytes: number[] = [];
  for (const [level, file] of levelFiles.entries()) {
    for (const part of parts) {
      const original = lod0Indices.get(part.primitive)!;
      if (level === 0) { part.primitive.setIndices(original); continue; }
      const result = part.levels[level - 1]!.indices;
      const array = original.getComponentType() === 5125 ? Uint32Array.from(result) : Uint16Array.from(result);
      part.primitive.setIndices(document.createAccessor().setType("SCALAR").setArray(array).setBuffer(document.getRoot().listBuffers()[0]!));
    }
    const bytes = await io.writeBinary(document);
    glbBytes.push(bytes.byteLength);
    await writeFile(path.join(args.out, file), bytes);
    for (const part of parts) {
      const current = part.primitive.getIndices()!;
      if (current !== lod0Indices.get(part.primitive)) { part.primitive.setIndices(lod0Indices.get(part.primitive)!); current.dispose(); }
    }
  }

  // Deviation of the LOD0 surface from each level's, per pose, measured on the shared (posed) vertex buffer: each
  // LOD0 vertex of a part to the nearest triangle of the whole dressed figure's level in the same pose.
  const capM = 0.05;
  const offsets: number[] = [];
  let vertexTotal = 0;
  for (const part of parts) { offsets.push(vertexTotal); vertexTotal += part.restPositions.length / 3; }
  const deformation = CONFIG.levels.map((level, l) => {
    const pixel = pixelSizeM(level.switchDistanceM);
    const levelIndices = Uint32Array.from(parts.flatMap((part, i) => Array.from(part.levels[l]!.indices, (index) => index + offsets[i]!)));
    return {
      level: level.level,
      switchDistanceM: level.switchDistanceM,
      pixelAtSwitchM: round(pixel),
      poses: CONFIG.poses.map((pose, p) => {
        const posed = new Float32Array(vertexTotal * 3);
        parts.forEach((part, i) => posed.set(part.posed[p]!, offsets[i]! * 3));
        let max = 0, sum = 0, n = 0, worst = "";
        const byPart: Record<string, { maxM: number; meanM: number }> = {};
        const partIds = parts.map((part, i) => Uint32Array.from(new Set(part.lod0), (index) => index + offsets[i]!));
        const all = surfaceDistances(posed, Uint32Array.from(partIds.flatMap((ids) => Array.from(ids))), posed, levelIndices, capM);
        let cursor = 0;
        for (const [i, part] of parts.entries()) {
          const distances = all.subarray(cursor, cursor + partIds[i]!.length);
          cursor += partIds[i]!.length;
          const partMax = Math.max(...distances), partSum = distances.reduce((a, b) => a + b, 0);
          const name = `${part.node.getName()}#${part.index}`;
          byPart[name] = { maxM: round(partMax), meanM: round(partSum / distances.length) };
          if (partMax > max) { max = partMax; worst = name; }
          sum += partSum;
          n += distances.length;
        }
        return { pose: pose.id, clip: pose.clip, timeSeconds: pose.timeSeconds, maxM: round(max), maxPx: round(max / pixel, 2), meanM: round(sum / n), worstPart: worst, parts: byPart };
      }),
    };
  });
  const worstPx = Math.max(...deformation.flatMap((level) => level.poses.map((pose) => pose.maxPx)));
  await writeFile(path.join(args.out, "evidence", "pose-deformation.json"), stablePrettyJson({
    schema: "asset-tooling-pose-deformation-v1",
    method: "Each LOD0 vertex of a part, skinned into the pose, to the nearest triangle of the whole dressed figure at that level in the same pose (the levels share LOD0's vertices). Distances capped at 5 cm; pixels on the 50° camera at 1080p at the level's switch distance.",
    levels: deformation,
  }));

  // Sockets live on the rig: the joints they attach to, with their rest frames, identical in every level.
  const sockets = JSON.parse(await readFile(path.join(args.body, "humanoid.body.male.default.humanoid-sockets.json"), "utf8"));
  const socketJoints = [...new Set<string>(sockets.sockets.map((socket: any) => socket.joint))].sort();
  const restByName = new Map([...rest].map(([node, matrix]) => [node.getName(), matrix]));
  await writeFile(path.join(args.out, "evidence", "socket-alignment.json"), stablePrettyJson({
    schema: "asset-tooling-socket-alignment-v1",
    rule: "Levels change index buffers only: the rig, its joints' rest frames, the sockets' joints and every garment's binding are LOD0's in every level.",
    sockets: sockets.sockets.map((socket: any) => ({ id: socket.id, joint: socket.joint, jointRestTranslation: [...restByName.get(socket.joint)!.slice(12, 15)].map((x) => round(x)) })).sort((a: any, b: any) => (a.id < b.id ? -1 : 1)),
    garments: garments.map(({ garment, node, maxJointOffsetM, hides }) => ({ garment, sourceNode: node, hides, reboundToBodyJoints: true, maxRestJointDifference: round(maxJointOffsetM, 9) })),
    hiddenBodyRegions: hidden,
  }));

  const perPart = parts.map((part) => ({
    part: `${part.node.getName()}#${part.index}`,
    material: part.primitive.getMaterial()?.getName() ?? null,
    morphTargets: part.primitive.listTargets().length,
    vertices: { source: part.welded.before, welded: part.welded.after },
    triangles: [part.primitive.getIndices()!.getCount() / 3, ...part.levels.map((level) => level.triangles)],
    errorM: part.levels.map((level) => round(level.errorM)),
    limitedBy: part.levels.map((level) => level.limitedBy),
  }));
  const totals = {
    verticesSource: parts.reduce((sum, part) => sum + part.welded.before, 0),
    verticesWelded: parts.reduce((sum, part) => sum + part.welded.after, 0),
    triangles: [0, ...CONFIG.levels.map(() => 0)].map((_, level) => perPart.reduce((sum, part) => sum + part.triangles[level]!, 0)),
    /** The vertices each level references: what a compact (separate vertex buffer) level would have to carry. */
    referencedVertices: [0, ...CONFIG.levels.map(() => 0)].map((_, level) => parts.reduce((sum, part) =>
      sum + new Set(level === 0 ? part.lod0 : part.levels[level - 1]!.indices).size, 0)),
  };
  const vertexBytes = parts.reduce((sum, part) => {
    let bytes = 0;
    for (const semantic of part.primitive.listSemantics()) bytes += part.primitive.getAttribute(semantic)!.getByteLength();
    for (const target of part.primitive.listTargets()) for (const semantic of target.listSemantics()) bytes += target.getAttribute(semantic)!.getByteLength();
    return sum + bytes;
  }, 0);
  const indexBytes = totals.triangles.map((_, level) => parts.reduce((sum, part) => {
    const bytesPerIndex = lod0Indices.get(part.primitive)!.getComponentType() === 5125 ? 4 : 2;
    return sum + (level === 0 ? part.primitive.getIndices()!.getCount() : part.levels[level - 1]!.indices.length) * bytesPerIndex;
  }, 0));
  await writeFile(path.join(args.out, "receipts", "build.json"), stablePrettyJson({
    schema: "asset-tooling-ranger-lod-build-v1",
    processor: "scripts/build-ranger-lod-candidate.ts (meshoptimizer simplifyWithAttributes, index-only, chained, LockBorder, ErrorAbsolute)",
    freePartRatioScale: levelScales,
    totals,
    sharedLayoutBytes: { vertexAttributesAndMorphTargets: vertexBytes, indicesPerLevel: indexBytes },
    glbBytes: Object.fromEntries(levelFiles.map((file, i) => [file, glbBytes[i]!])),
    parts: perPart,
  }));

  const input: ProductionCandidateInput = {
    logicalAssetId: LOGICAL_ASSET_ID,
    facets: FACETS,
    config: CONFIG as never,
    producer: {
      repository: "moritzbrantner/asset-tooling",
      revision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPOSITORY_ROOT, encoding: "utf8" }).trim(),
      processors,
      receipts: [{ kind: "build-observations", path: "receipts/build.json" }],
    },
    recipes,
    sources: sourceList,
    baseline: { source: "release", id: "humanoid-body-male:humanoid.body.male:default+humanoid-clothing:humanoid-clothing.ranger.*:male", sha256: null },
    lods: levelFiles.map((file, level) => ({ path: file, switchDistanceM: level === 0 ? null : CONFIG.levels[level - 1]!.switchDistanceM })),
    sockets: socketJoints,
    collision: { declaration: "none", reason: "The game owns the Ranger's movement and hit/hurt volumes (mmorpg#1434 exports them); levels change index buffers only, never the rig those volumes follow." },
    evidence: {
      "pose-deformation": { path: "evidence/pose-deformation.json", summary: `Over ${CONFIG.poses.length} gameplay poses, every level's surface stays within ${worstPx} px of LOD0's at its switch distance on the 50° camera` },
      "socket-alignment": { path: "evidence/socket-alignment.json", summary: "Rig, socket joints and garment bindings are LOD0's in every level; the seven garments rebind exactly to the body's joints" },
    },
    review: {
      instructions: [
        "Dressed male Ranger as the clients draw it: the generic male body without the regions the garments hide, plus the seven Ranger garments, on the one rig.",
        "Levels are index-only over LOD0's vertices: skin weights, UVs, colours and all morph targets are LOD0's. Check a heavy or broad build does not change at a switch.",
        `Compare each level with LOD0 at the 50° game camera: lod0 at ${CAMERA.nearM} m, lod1 at its ${CONFIG.levels[0]!.switchDistanceM} m switch, lod2 at its ${CONFIG.levels[1]!.switchDistanceM} m switch, in every pose below.`,
        "Look for: merged fingers, blobby bracers and straps, flattened buckles, a faceted hood opening, garment gaps or the body showing through at bent joints.",
      ],
      views: [
        { lod: 0, distanceM: CAMERA.nearM },
        ...CONFIG.levels.flatMap((level) => [{ lod: level.level, distanceM: CAMERA.nearM }, { lod: level.level, distanceM: level.switchDistanceM }]),
      ],
      poses: CONFIG.poses.map((pose) => ({ clip: pose.clip, timeSeconds: pose.timeSeconds })),
    },
  };
  const { manifestSha256 } = await writeProductionCandidate(args.out, input);
  console.log(JSON.stringify({ status: "built", candidate: path.relative(REPOSITORY_ROOT, args.out), manifestSha256, processingMs: Math.round(processingMs), totals, glbBytes }, null, 1));
}

if (import.meta.main) await main();

export { productionCandidateInput };
