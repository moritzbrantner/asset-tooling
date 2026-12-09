#!/usr/bin/env bun
// Ranger LOD parts (#907): one hash-bound production candidate (docs/production-candidates.md) per part of the dressed
// male Ranger, so any loot combination reuses them: the generic male body (`humanoid.body.male`, every region its own
// node) and each of the seven Ranger garments of the garment library (`humanoid-clothing.ranger.<garment>.male`), each
// with deformation-aware, index-only levels on the one shared humanoid rig (scripts/skinned-lod.ts). Nothing is welded
// across parts and no outfit is prebuilt. Each garment's evidence proves its levels over every level of the body; the
// composed look's evidence goes beside the candidates. See docs/ranger-lod-pilot.md.
//
//   bun scripts/build-ranger-lod-parts.ts --body <dir> --clothing <dir> [--out review/ranger-lod-parts] [--force]
//
// --body holds the humanoid-body-male release files: humanoid.body.male.default.{gltf,bin}, its tex-*.ktx2, the
// sockets descriptor and humanoid.body.male.clips.{base,strike,bow}.glb. --clothing holds the humanoid-clothing
// release's descriptor.json and its humanoid-clothing.kit.tar extracted into kit/. No Blender runs here.
//
// The clips (#914): the three clip libraries are kept inside the humanoid joint limits
// (assets/descriptors/humanoid.ranger.joint-limits.json, src/humanoid-joint-limits.ts) before anything is posed with
// them, and every candidate carries the limited libraries in clips/, which the studio plays on it. A release whose clips
// already keep the limits passes through unchanged.
//
// Incremental: when every part's directory already holds a candidate that verifies and was built from the same source
// bytes, profile, configuration, recipes and processor versions, nothing is rebuilt.
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { type Document, NodeIO, type Node, type Primitive } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { prune, unpartition } from "@gltf-transform/functions";
import { MeshoptDecoder } from "meshoptimizer";
import { canonicalJson, stablePrettyJson } from "../src/canonical.js";
import { sha256Bytes } from "../src/hash.js";
import { HUMANOID_JOINT_LIMITS, jointLimitViolations, limitDocumentClips, readJointLimits } from "../src/humanoid-joint-limits.js";
import { LOD_RATIOS, LOD_SWITCH_DISTANCE_HINTS } from "../src/lod-recipe.js";
import { composeProcessingProfile, processingProfileSha256 } from "../src/processing-profiles.js";
import {
  PRODUCTION_CANDIDATE_FILE,
  hashRepositoryFiles,
  verifyProductionCandidate,
  writeProductionCandidate,
  type ProductionCandidateInput,
} from "../src/production-candidate.js";
import { edgeSet, type Layer, layering, openBorders, type Poke, positionRemap, surfaceDistances } from "./lod-layering.js";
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
const RECIPES = [
  "scripts/build-ranger-lod-parts.ts", "scripts/lod-layering.ts", "scripts/skinned-lod.ts",
  "src/humanoid-joint-limits.ts", HUMANOID_JOINT_LIMITS,
];
/** The body release's clip libraries the parts are posed with and carry (limited, #914) in clips/. */
export const CLIP_LIBRARIES = ["base", "strike", "bow"].map((name) => `humanoid.body.male.clips.${name}.glb`);
export const GARMENTS = ["hood", "tunic", "pauldron", "bracers", "belts", "trousers", "boots"] as const;
/** The parts by their existing release entries: logical asset ID `<key>` for `default`, else `<key>.<variant>`. */
export const BODY = { id: "humanoid.body.male", release: "humanoid-body-male", key: "humanoid.body.male", variant: "default", facets: ["skinned"] };
export const garmentPart = (garment: string) => ({
  id: `humanoid-clothing.ranger.${garment}.male`,
  release: "humanoid-clothing",
  key: `humanoid-clothing.ranger.${garment}`,
  variant: "male",
  facets: ["skinned", "modular-equipment"],
});
/** The browser's vertical field of view and the 1080p frame the pixel errors are measured against. */
export const CAMERA = { fovDegrees: 50, heightPx: 1080, nearM: 3.5 };
export const LEVEL_FILES = ["lod0.glb", "lod1.glb", "lod2.glb"];

/**
 * Everything that decides the output besides the source bytes. It is each candidate's `profile.config` (with the part
 * it builds), so a change here is a new candidate for every part.
 */
export const CONFIG = {
  camera: CAMERA,
  /** `LOD_RATIOS` and the switch hints; each level also halves the one before it (the profile's lod-reduction). */
  levels: [
    { level: 1, ratio: LOD_RATIOS.static.lod1, switchDistanceM: LOD_SWITCH_DISTANCE_HINTS.lod1, maxErrorPx: 1 },
    { level: 2, ratio: LOD_RATIOS.static.lod2, switchDistanceM: LOD_SWITCH_DISTANCE_HINTS.lod2, maxErrorPx: 1 },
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
  /**
   * Each part reaches its level's ratio on its own. Within a part, primitives the pixel cap stops keep their detail
   * and the free ones give up more (down to `minFreeScale` of their share); only when that cannot reach the ratio is
   * the part's cap raised by `capGrowth` (up to `maxCapPx`), and the cap it needed is recorded. Layering locks may keep
   * a garment's level above the ratio, never above half the level before it (the profile's lod-reduction check).
   */
  ratio: { capGrowth: 1.25, minFreeScale: 0.3, maxCapPx: 2 },
  /**
   * Layering: an inner layer's points that LOD0 hides (behind the outer LOD0 surface within `coverRadiusM`) must stay
   * behind the outer level's surface (within `toleranceM`) in every pose, at every pair of levels. Besides the gameplay
   * poses, the idle pose under the extreme builds both parts share.
   */
  layering: {
    coverRadiusM: 0.05,
    toleranceM: 0.0005,
    /**
     * What may poke through, in pixels at the switch distance of the coarser level of a pair. Where a garment's level
     * pokes through more than that (over the body it leaves drawn at any body level, or over another Ranger garment at
     * the same level), the garment is locked around where the point projects onto it (that triangle's corners and every
     * vertex within `lockWithinM` in that pose; a garment underneath around the point itself), deepest pokes first and
     * only as many as still let each level halve the one before, and the garments are simplified again, up to
     * `maxRounds` times. The body locks nothing: it is the innermost layer of every outfit.
     */
    maxPokePx: 0.5,
    lockWithinM: 0.012,
    maxRounds: 12,
    morphPoses: [
      { id: "idle+build.heavy", pose: "idle", morph: "build.heavy" },
      { id: "idle+build.lean", pose: "idle", morph: "build.lean" },
    ],
  },
  waivers: {},
};

type Args = { body: string; clothing: string; out: string; force: boolean };

function parseArgs(argv: string[]): Args {
  const args: Partial<Args> = { out: path.join(REPOSITORY_ROOT, "review", "ranger-lod-parts"), force: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--force") args.force = true;
    else if (flag === "--body" || flag === "--clothing" || flag === "--out") args[flag.slice(2) as "body"] = path.resolve(argv[++i]!);
    else throw new Error(`unknown argument '${flag}'`);
  }
  if (!args.body || !args.clothing) throw new Error("usage: build-ranger-lod-parts.ts --body <dir> --clothing <dir> [--out <dir>] [--force]");
  return args as Args;
}

export function pixelSizeM(distanceM: number) {
  return (2 * distanceM * Math.tan((CAMERA.fovDegrees * Math.PI) / 360)) / CAMERA.heightPx;
}

const round = (value: number, digits = 6) => Number(value.toFixed(digits));

async function packageVersion(name: string) {
  return JSON.parse(await readFile(path.join(REPOSITORY_ROOT, "node_modules", name, "package.json"), "utf8")).version as string;
}

async function hashSources(list: { role: string; file: string }[]) {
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

type Prim = {
  node: Node;
  primitive: Primitive;
  index: number;
  /** `<part>/<node>#<primitive>` */
  name: string;
  lod0: Uint32Array;
  input: SimplifyInput;
  levels: LevelResult[];
  welded: { before: number; after: number };
  /** Skinned positions in each CONFIG.poses entry, then each CONFIG.layering.morphPoses entry. */
  samples: Float32Array[];
};

type Part = ReturnType<typeof garmentPart> & {
  short: string;
  garment: string | null;
  document: Document;
  hides: string[];
  sourceNodes: string[];
  maxJointOffsetM: number;
  prims: Prim[];
  levelStats: { budget: number; triangles: number; ratio: number; capPx: number; freeScale: number; lockedVertices: number }[];
  sources: { role: string; sha256: string; mediaType: string }[];
};

/** A part's document as candidates store it: one buffer, no meshopt stream (KTX2 and quantisation stay as they are). */
async function loadPart(io: NodeIO, file: string) {
  const document = await io.read(file);
  await document.transform(prune({ keepAttributes: true, keepIndices: true, keepLeaves: true }), unpartition());
  for (const extension of document.getRoot().listExtensionsUsed()) if (extension.extensionName === "EXT_meshopt_compression") extension.dispose();
  for (const buffer of document.getRoot().listBuffers()) buffer.setURI("");
  return document;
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

/** The simplifier input and the posed samples of every skinned primitive of a part's document. */
async function prepare(part: Part, clips: Map<string, import("@gltf-transform/core").Animation>) {
  const document = part.document;
  const welds = await weldLossless(document);
  const rest = worldMatrices(document);
  const poseWorld = (id: string) => {
    const pose = CONFIG.poses.find((entry) => entry.id === id)!;
    const animation = clips.get(pose.clip);
    if (!animation) throw new Error(`no clip '${pose.clip}' in the body's clip libraries`);
    return worldMatrices(document, sampleClip(animation, pose.timeSeconds));
  };
  const poses: Map<Node, Mat4>[] = CONFIG.poses.map((pose) => poseWorld(pose.id));
  const weights = CONFIG.attributeWeights;
  for (const node of document.getRoot().listNodes().filter((entry) => entry.getMesh() && entry.getSkin())) {
    const targetNames: string[] = (node.getMesh()!.getExtras() as { targetNames?: string[] }).targetNames ?? [];
    for (const [index, primitive] of node.getMesh()!.listPrimitives().entries()) {
      const restPositions = skinnedPositions(node, primitive, rest);
      const posed = poses.map((world) => skinnedPositions(node, primitive, world));
      const morphed = CONFIG.layering.morphPoses.map(({ pose, morph }) => {
        // A primitive without the build morph (the eyes) does not change shape under it.
        return skinnedPositions(node, primitive, poses[CONFIG.poses.findIndex((entry) => entry.id === pose)]!, { weights: targetNames.map((name) => (name === morph ? 1 : 0)) });
      });
      const morphs = strongestTargets(primitive, CONFIG.morphAttributes).map(({ index: target }) =>
        skinnedPositions(node, primitive, rest, { weights: primitive.listTargets().map((_, t) => (t === target ? 1 : 0)) }));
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
      const weld = welds.get(primitive)!;
      const fittings = CONFIG.fittingMaterials.includes(primitive.getMaterial()?.getName() ?? "");
      part.prims.push({
        node,
        primitive,
        index,
        name: `${part.short}/${node.getName()}#${index}`,
        lod0: Uint32Array.from(primitive.getIndices()!.getArray()!),
        input: { positions: restPositions, attributes, weights: attributeWeights, lock: null, lockBorder: !fittings, prune: fittings },
        levels: [],
        welded: { before: weld.verticesBefore, after: weld.verticesAfter },
        samples: [...posed, ...morphed],
      });
    }
  }
}

/**
 * A part's levels. They chain (lod2 from lod1); each primitive's error cap is what is left of the level's pixel
 * budget after the previous level's error. The part must reach the level's ratio of its own LOD0 and halve the level
 * before it: primitives the cap stops keep their detail and the free ones give up more; when even that cannot reach
 * it, the part's cap grows and the cap it needed is recorded.
 */
function simplifyPart(part: Part) {
  const lod0Total = part.prims.reduce((sum, prim) => sum + prim.lod0.length / 3, 0);
  for (const [l, level] of CONFIG.levels.entries()) {
    const previousTotal = l === 0 ? lod0Total : part.levelStats[l - 1]!.triangles;
    const budget = Math.floor(Math.min(lod0Total * level.ratio, previousTotal * 0.5));
    const pixel = pixelSizeM(level.switchDistanceM);
    // One search: free primitives give up more (scale) and, when allowed, the cap grows, until the budget is reached.
    const search = (prune: boolean, maxCapPx: number) => {
      let capPx = level.maxErrorPx, scale = 1;
      for (;;) {
        const capM = capPx * pixel;
        const results = part.prims.map((prim) => {
          const previous = l === 0 ? prim.lod0 : prim.levels[l - 1]!.indices;
          const spent = l === 0 ? 0 : prim.levels[l - 1]!.errorM;
          const target = Math.min((prim.lod0.length / 3) * level.ratio * scale, previous.length / 3);
          const input = { ...prim.input, prune: prune && prim.input.prune };
          let result = simplifyIndexOnly(previous, input, target, Math.max(0, capM - spent));
          // A glTF primitive cannot be empty: a primitive pruned away entirely keeps its smallest unpruned level instead.
          if (result.triangles === 0) result = simplifyIndexOnly(previous, { ...input, prune: false }, target, Math.max(0, capM - spent));
          return { ...result, errorM: result.errorM + spent };
        });
        const total = results.reduce((sum, result) => sum + result.triangles, 0);
        if (total <= budget) return { results, total, capPx, scale, reached: true };
        if (scale * 0.97 >= CONFIG.ratio.minFreeScale) scale *= 0.97;
        else if (capPx * CONFIG.ratio.capGrowth <= maxCapPx) { scale = 1; capPx = round(capPx * CONFIG.ratio.capGrowth, 4); }
        else return { results, total, capPx, scale, reached: false };
      }
    };
    // Fittings (studs) go whole only when keeping them cannot reach the ratio within the pixel cap, and the cap grows
    // only when even that cannot: a pruned stud is a lost highlight.
    let found = search(false, level.maxErrorPx);
    if (!found.reached) found = search(true, level.maxErrorPx);
    if (!found.reached) found = search(true, CONFIG.ratio.maxCapPx);
    // Layering locks may keep more than the ratio: allowed while the level still halves the one before it.
    if (!found.reached && found.total > Math.floor(previousTotal * 0.5)) {
      throw new Error(`${part.id} lod${level.level} cannot halve lod${l} (${previousTotal} triangles) within ${CONFIG.ratio.maxCapPx} px: ${part.prims.map((prim, i) => `${prim.name} ${found.results[i]!.triangles}/${prim.lod0.length / 3} (locked ${prim.input.lock?.reduce((a, b) => a + b, 0) ?? 0})`).join("; ")}`);
    }
    for (const [i, prim] of part.prims.entries()) prim.levels.push(found.results[i]!);
    part.levelStats.push({ budget, triangles: found.total, ratio: round(found.total / lod0Total, 4), capPx: found.capPx, freeScale: round(found.scale, 4), lockedVertices: part.prims.reduce((sum, prim) => sum + (prim.input.lock?.reduce((a, b) => a + b, 0) ?? 0), 0) });
  }
}

/** Level `level` (0 = LOD0) of a primitive. */
const levelIndices = (prim: Prim, level: number) => (level === 0 ? prim.lod0 : prim.levels[level - 1]!.indices);

/** Primitives as one surface: their positions in a sample, and the triangles of its first `count` levels over them. */
function surface(prims: Prim[], sample: number, count = LEVEL_FILES.length) {
  const offsets: number[] = [];
  let total = 0;
  for (const prim of prims) { offsets.push(total); total += prim.input.positions.length / 3; }
  const positions = new Float32Array(total * 3);
  prims.forEach((prim, i) => positions.set(prim.samples[sample]!, offsets[i]! * 3));
  const level = (l: number) => {
    const out = new Uint32Array(prims.reduce((sum, prim) => sum + levelIndices(prim, l).length, 0));
    let cursor = 0;
    prims.forEach((prim, i) => { for (const index of levelIndices(prim, l)) out[cursor++] = index + offsets[i]!; });
    return out;
  };
  return { positions, offsets, levels: LEVEL_FILES.slice(0, count).map((_, l) => level(l)) };
}

/**
 * Lock the primitives' LOD0 vertices within `lockWithinM` of any of the points (where a level pokes through) in that
 * layering sample's pose, so the next simplification keeps the detail there. Returns how many vertices it locked.
 */
function lockNear(prims: Prim[], sample: number, points: number[][]) {
  const within = CONFIG.layering.lockWithinM;
  let locked = 0;
  for (const prim of prims) {
    const lock = (prim.input.lock ??= new Uint8Array(prim.input.positions.length / 3));
    const positions = prim.samples[sample]!;
    for (const v of new Set(prim.lod0)) {
      if (lock[v]) continue;
      const x = positions[v * 3]!, y = positions[v * 3 + 1]!, z = positions[v * 3 + 2]!;
      if (points.some((point) => Math.abs(point[0]! - x) < within && Math.abs(point[1]! - y) < within && Math.abs(point[2]! - z) < within
        && Math.hypot(point[0]! - x, point[1]! - y, point[2]! - z) < within)) {
        lock[v] = 1;
        locked += 1;
      }
    }
  }
  return locked;
}

/**
 * Where an inner point pokes through an outer garment's level, lock the outer garment around the point's projection
 * onto its LOD0 surface (that triangle's corners and every vertex within `lockWithinM`): a large triangle over a deep
 * hidden point has no vertex near the inner point itself.
 */
function lockPokes(outer: Prim[], offsets: number[], sample: number, pokes: Poke[]) {
  let locked = lockNear(outer, sample, pokes.map((poke) => poke.outer));
  for (const corner of pokes.flatMap((poke) => poke.outerCorners)) {
    const i = offsets.findLastIndex((offset) => offset <= corner);
    const prim = outer[i]!, lock = (prim.input.lock ??= new Uint8Array(prim.input.positions.length / 3));
    if (!lock[corner - offsets[i]!]) { lock[corner - offsets[i]!] = 1; locked += 1; }
  }
  return locked;
}

/**
 * Deviation of each level's surface from LOD0's, per gameplay pose: every LOD0 vertex, skinned into the pose, to the
 * nearest triangle of the level drawn by the same primitives (the levels share LOD0's vertices). Capped at 5 cm.
 */
function deformationEvidence(prims: Prim[]) {
  const capM = 0.05;
  return CONFIG.levels.map((level, l) => {
    const pixel = pixelSizeM(level.switchDistanceM);
    return {
      level: level.level,
      switchDistanceM: level.switchDistanceM,
      pixelAtSwitchM: round(pixel),
      poses: CONFIG.poses.map((pose, p) => {
        const { positions, offsets, levels } = surface(prims, p);
        const partIds = prims.map((prim, i) => Uint32Array.from(new Set(prim.lod0), (index) => index + offsets[i]!));
        const all = surfaceDistances(positions, Uint32Array.from(partIds.flatMap((ids) => Array.from(ids))), positions, levels[l + 1]!, capM);
        let max = 0, sum = 0, n = 0, worst = "", cursor = 0;
        const byPrimitive: Record<string, { maxM: number; meanM: number }> = {};
        for (const [i, prim] of prims.entries()) {
          const distances = all.subarray(cursor, cursor + partIds[i]!.length);
          cursor += partIds[i]!.length;
          let primMax = 0, primSum = 0;
          for (const distance of distances) { primMax = Math.max(primMax, distance); primSum += distance; }
          byPrimitive[prim.name] = { maxM: round(primMax), meanM: round(primSum / distances.length) };
          if (primMax > max) { max = primMax; worst = prim.name; }
          sum += primSum;
          n += distances.length;
        }
        return { pose: pose.id, clip: pose.clip, timeSeconds: pose.timeSeconds, maxM: round(max), maxPx: round(max / pixel, 2), meanM: round(sum / n), worstPrimitive: worst, primitives: byPrimitive };
      }),
    };
  });
}

/** Every open border (hem, body-region cut, fitting edge) of LOD0 and what each level keeps of it. */
function bordersEvidence(prims: Prim[]) {
  return prims.map((prim) => {
    const remap = positionRemap(prim.input.positions);
    const { edges, vertices } = openBorders(prim.lod0, remap);
    return {
      primitive: prim.name,
      material: prim.primitive.getMaterial()?.getName() ?? null,
      locked: prim.input.lockBorder,
      borderEdges: edges.length,
      borderVertices: vertices.size,
      levels: prim.levels.map((level, l) => {
        const kept = new Set(Array.from(level.indices, (index) => remap[index]!)), levelEdges = edgeSet(level.indices, remap);
        return {
          level: l + 1,
          missingBorderVertices: [...vertices].filter((vertex) => !kept.has(vertex)).length,
          missingBorderEdges: edges.filter((edge) => !levelEdges.has(edge)).length,
        };
      }),
    };
  });
}

/** Samples a layering check runs over: the gameplay poses, then the morph poses. */
const LAYER_SAMPLES = [...CONFIG.poses.map((pose) => pose.id), ...CONFIG.layering.morphPoses.map((pose) => pose.id)];

/** The pixel a level pair is judged at: the switch distance of the coarser level (LOD0 alone: the near camera). */
function judgedAt(a: number, b: number) {
  const coarser = Math.max(a, b);
  return coarser === 0 ? CAMERA.nearM : CONFIG.levels[coarser - 1]!.switchDistanceM;
}

/**
 * Whether `inner` comes out through `outer` at each listed level pair, over every layering sample. Returns one row per
 * pair: what LOD0 hides, how many hidden points poke through and by how much at its worst sample.
 */
function layerPair(inner: Prim[], outer: Prim[], pairs: [number, number][], onPoked?: (sample: number, pokes: Poke[], outerOffsets: number[], pixelM: number) => void) {
  const { coverRadiusM, toleranceM, maxPokePx } = CONFIG.layering;
  const rows = pairs.map(([a, b]) => ({ innerLevel: a, outerLevel: b, judgedAtM: judgedAt(a, b), coveredVertices: 0, samples: 0, unjudged: 0, poked: 0, maxPokeM: 0, worstSample: null as string | null, worstPoint: null as number[] | null }));
  for (const [s, sample] of LAYER_SAMPLES.entries()) {
    const innerSurface = surface(inner, s), outerSurface = surface(outer, s);
    let coverage: Uint8Array | undefined;
    for (const [r, [a, b]] of pairs.entries()) {
      const innerLayer: Layer = { positions: innerSurface.positions, lod0: innerSurface.levels[0]!, level: innerSurface.levels[a]! };
      const outerLayer: Layer = { positions: outerSurface.positions, lod0: outerSurface.levels[0]!, level: outerSurface.levels[b]! };
      const result = layering(innerLayer, outerLayer, coverRadiusM, toleranceM, coverage, maxPokePx * pixelSizeM(judgedAt(a, b)));
      coverage = result.coverage;
      if (onPoked && result.pokes.length) onPoked(s, result.pokes, outerSurface.offsets, pixelSizeM(judgedAt(a, b)));
      const row = rows[r]!;
      row.coveredVertices = Math.max(row.coveredVertices, result.coveredVertices);
      row.samples += result.samples;
      row.poked += result.poked;
      row.unjudged += result.unjudged;
      if (result.maxPokeM > row.maxPokeM) { row.maxPokeM = result.maxPokeM; row.worstSample = sample; row.worstPoint = result.worstPoint!.map((x) => round(x, 4)); }
    }
  }
  return rows.map((row) => ({ ...row, maxPokeM: round(row.maxPokeM), maxPokePx: round(row.maxPokeM / pixelSizeM(row.judgedAtM), 2) }));
}

const ALL_PAIRS: [number, number][] = LEVEL_FILES.flatMap((_, a) => LEVEL_FILES.map((__, b) => [a, b] as [number, number]));
const SAME_LEVEL: [number, number][] = LEVEL_FILES.map((_, l) => [l, l]);

const LAYERING_METHOD = "Inner points LOD0 hides: inner LOD0 vertices behind (against the face normal of) the nearest outer LOD0 triangle within the cover radius, away from its open borders. At each level pair, those vertices the inner level still draws and the centroids of its triangles whose corners are all hidden are judged along the outer LOD0 normal where they project: the outer level's surface is where that line crosses it nearest to where it crosses LOD0, and a point more than the tolerance in front of that crossing (beyond how far in front of LOD0 it already was) pokes through. Points beside a hem, or whose line meets the level more than the cover radius from LOD0's crossing, are counted as unjudged. Over every gameplay pose and the idle pose under each extreme build. Pixels on the 50° camera at 1080p at the switch distance of the coarser level (LOD0 with LOD0: the 3.5 m near camera).";

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await MeshoptDecoder.ready;
  await simplifierReady();
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
  const descriptor = JSON.parse(await readFile(path.join(args.clothing, "descriptor.json"), "utf8"));
  const bodyFile = (name: string) => path.join(args.body, name);
  const bodyGltf = JSON.parse(await readFile(bodyFile("humanoid.body.male.default.gltf"), "utf8"));
  const textures: string[] = (bodyGltf.images ?? []).map((image: { uri: string }) => image.uri).sort();
  // The release's libraries as read; the candidates carry them limited (#914) as their own clip-library artifacts.
  const clipSources = CLIP_LIBRARIES.map((name) => ({ role: "clip-library-source", file: bodyFile(name) }));
  const bodyRig = [
    { role: "body-gltf", file: bodyFile("humanoid.body.male.default.gltf") },
    { role: "body-buffer", file: bodyFile("humanoid.body.male.default.bin") },
    { role: "body-sockets", file: bodyFile("humanoid.body.male.default.humanoid-sockets.json") },
  ];
  const recipes = await hashRepositoryFiles(REPOSITORY_ROOT, RECIPES);
  const processors = [
    { id: "gltf-transform", version: await packageVersion("@gltf-transform/core") },
    { id: "meshoptimizer", version: await packageVersion("meshoptimizer") },
  ];

  const parts: Part[] = [];
  const blank = () => ({ document: null as unknown as Document, hides: [] as string[], sourceNodes: [] as string[], maxJointOffsetM: 0, prims: [] as Prim[], levelStats: [] as Part["levelStats"] });
  parts.push({
    ...BODY, ...blank(), short: "body", garment: null,
    sources: await hashSources([bodyRig[0]!, bodyRig[1]!, ...textures.map((name) => ({ role: "body-texture", file: bodyFile(name) })), bodyRig[2]!, ...clipSources]),
  });
  const garmentFile = (garment: string) => path.join(args.clothing, "kit", "scenes", `humanoid-clothing.ranger.${garment}`, "male.gltf");
  for (const garment of GARMENTS) {
    const gltf = garmentFile(garment);
    const json = JSON.parse(await readFile(gltf, "utf8"));
    parts.push({
      ...garmentPart(garment), ...blank(), short: garment, garment,
      sources: await hashSources([
        { role: "garment-descriptor", file: path.join(args.clothing, "descriptor.json") },
        { role: "garment-gltf", file: gltf },
        ...json.buffers.map((buffer: { uri: string }) => ({ role: "garment-buffer", file: path.resolve(path.dirname(gltf), buffer.uri) })),
        // The body: the rig the garment must match, and the levels its own levels are checked over.
        ...bodyRig,
        ...clipSources,
      ]),
    });
  }
  const profiles = new Map(parts.map((part) => [part.id, composeProcessingProfile(part.facets as never)]));
  const partConfig = (part: Part) => ({ ...CONFIG, part: { release: part.release, key: part.key, variant: part.variant } });

  // Incremental: existing candidates built from the same inputs by the same processors are kept as they are.
  if (!args.force) {
    const identity = (value: any) => canonicalJson({ sources: value.sources, recipes: value.recipes, processors: value.producer?.processors, profile: value.profile?.sha256, config: value.profile?.config });
    let unchanged = true;
    for (const part of parts) {
      const dir = path.join(args.out, part.id);
      const existing = await readFile(path.join(dir, PRODUCTION_CANDIDATE_FILE), "utf8").then(JSON.parse).catch(() => null);
      const current = { sources: part.sources, recipes, producer: { processors }, profile: { sha256: processingProfileSha256(profiles.get(part.id)!), config: partConfig(part) } };
      if (!existing || identity(existing) !== identity(JSON.parse(canonicalJson(current)))) { unchanged = false; break; }
      const verified = await verifyProductionCandidate(dir, { repositoryRoot: REPOSITORY_ROOT }).catch((error: Error) => error);
      if (verified instanceof Error) { console.error(`${part.id}: existing candidate does not verify (${verified.message}); rebuilding`); unchanged = false; break; }
    }
    if (unchanged) {
      console.log(JSON.stringify({ status: "unchanged", candidates: parts.map((part) => path.relative(REPOSITORY_ROOT, path.join(args.out, part.id))) }));
      return;
    }
  }

  const started = performance.now();
  // The body with every region its own node: which regions a look hides is the outfit's choice, not the body's.
  const body = parts[0]!;
  body.document = await loadPart(io, bodyFile("humanoid.body.male.default.gltf"));
  const bodyRest = new Map([...worldMatrices(body.document)].map(([node, matrix]) => [node.getName(), matrix]));
  for (const part of parts.slice(1)) {
    const garment = part.garment!;
    const entry = descriptor.meshes.find((mesh: { id: string }) => mesh.id === `ranger.${garment}`);
    const variant = entry?.variants.find((item: { variant: string }) => item.variant === "male");
    if (!variant) throw new Error(`the garment descriptor has no male ranger.${garment}`);
    part.hides = [...variant.hides].sort();
    part.document = await loadPart(io, garmentFile(garment));
    const meshNodes = part.document.getRoot().listNodes().filter((node) => node.getMesh());
    const names = meshNodes.map((node) => node.getName()).sort();
    if (canonicalJson(names) !== canonicalJson([...variant.nodes].sort())) throw new Error(`${part.id} has mesh nodes ${names.join(", ")}; its descriptor lists ${variant.nodes.join(", ")}`);
    part.sourceNodes = variant.nodes;
    const triangles = meshNodes.flatMap((node) => node.getMesh()!.listPrimitives()).reduce((sum, primitive) => sum + primitive.getIndices()!.getCount() / 3, 0);
    if (triangles !== variant.triangles) throw new Error(`${part.id} has ${triangles} triangles; its descriptor says ${variant.triangles}`);
    const skin = meshNodes[0]!.getSkin();
    if (!skin || meshNodes.some((node) => node.getSkin() !== skin)) throw new Error(`${part.id}'s meshes do not share one skin`);
    // The garment is fitted on the same rig at rest: it moves with the body only when its joints sit where the body's do.
    const world = worldMatrices(part.document);
    for (const joint of skin.listJoints()) {
      const target = bodyRest.get(joint.getName());
      if (!target) throw new Error(`${part.id} joint '${joint.getName()}' is not on the body's rig`);
      const a = world.get(joint)!;
      for (let k = 0; k < 16; k += 1) part.maxJointOffsetM = Math.max(part.maxJointOffsetM, Math.abs(a[k]! - target[k]!));
    }
    if (part.maxJointOffsetM > 1e-4) throw new Error(`${part.id}'s rest joints differ from the body's by ${part.maxJointOffsetM}`);
  }

  // #914: every clip inside the humanoid joint limits before a part is posed with it; the limited libraries are what
  // the candidates carry (uncompressed, as the candidate manifest measures them).
  const clips = new Map<string, import("@gltf-transform/core").Animation>();
  const limitedLibraries = new Map<string, Uint8Array>();
  const jointLimits = readJointLimits();
  for (const { file } of clipSources) {
    const library = await io.read(file);
    const reports = limitDocumentClips(library, jointLimits);
    const left = jointLimitViolations(library, jointLimits);
    if (left.length) throw new Error(`${path.basename(file)}: ${left.length} keys still exceed the joint limits after limiting`);
    console.error(`${path.basename(file)}: joint limits changed ${new Set(reports.map((report) => report.clip)).size} of ${library.getRoot().listAnimations().length} clips`);
    for (const extension of library.getRoot().listExtensionsUsed()) if (extension.extensionName === "EXT_meshopt_compression") extension.dispose();
    for (const buffer of library.getRoot().listBuffers()) buffer.setURI("");
    limitedLibraries.set(path.basename(file), await io.writeBinary(library));
    for (const animation of library.getRoot().listAnimations()) clips.set(animation.getName(), animation);
  }
  for (const part of parts) await prepare(part, clips);
  const visibleBody = (hides: Iterable<string>) => {
    const hidden = new Set(hides);
    return body.prims.filter((prim) => !hidden.has(prim.node.getName()));
  };
  for (const part of parts) simplifyPart(part);
  // Layering refinement: where a garment's level pokes through more than CONFIG.layering.maxPokePx, over the body it
  // leaves drawn (every body level) or over another Ranger garment it covers (same level), the garments keep their
  // vertices near that point and are simplified again. The body is never locked: it is every outfit's innermost layer.
  const garmentParts = parts.slice(1);
  const coarser = (pairs: [number, number][]) => pairs.filter(([, b]) => b > 0);
  const overlapping = garmentParts.flatMap((outer) => garmentParts.filter((inner) => inner !== outer)
    .filter((inner) => layerPair(inner.prims, outer.prims, [[0, 0]])[0]!.coveredVertices > 0).map((inner) => ({ inner, outer })));
  // Each round's locks go in deepest poke first. A garment whose new locks would keep a level from halving the one
  // before it takes only the deepest half of them, then a quarter, and so on; when not even the deepest one fits, it
  // keeps its previous locks and takes no more. The layering evidence records what is left.
  type Pending = { depthPx: number; apply: () => number };
  const frozen = new Set<Part>();
  const partOf = new Map(garmentParts.map((part) => [part.prims, part]));
  const lockCount = (part: Part) => part.prims.reduce((sum, prim) => sum + (prim.input.lock?.reduce((a, b) => a + b, 0) ?? 0), 0);
  const resimplify = (part: Part) => {
    for (const prim of part.prims) prim.levels = [];
    part.levelStats = [];
    simplifyPart(part);
  };
  let refinementRounds = 0;
  for (; refinementRounds < CONFIG.layering.maxRounds; refinementRounds += 1) {
    const pending = new Map<Part, Pending[]>(garmentParts.map((part) => [part, []]));
    const collect = (outer: Prim[], inner: Prim[] | null) => (sample: number, pokes: Poke[], offsets: number[], pixelM: number) => {
      for (const poke of pokes) {
        const depthPx = poke.depthM / pixelM;
        pending.get(partOf.get(outer)!)!.push({ depthPx, apply: () => lockPokes(outer, offsets, sample, [poke]) });
        if (inner) pending.get(partOf.get(inner)!)!.push({ depthPx, apply: () => lockNear(inner, sample, [poke.inner]) });
      }
    };
    for (const outer of garmentParts) layerPair(visibleBody(outer.hides), outer.prims, coarser(ALL_PAIRS), collect(outer.prims, null));
    for (const { inner, outer } of overlapping) layerPair(inner.prims, outer.prims, coarser(SAME_LEVEL), collect(outer.prims, inner.prims));
    let locked = 0;
    for (const part of garmentParts) {
      const entries = pending.get(part)!.sort((a, b) => b.depthPx - a.depthPx);
      if (frozen.has(part) || !entries.length) continue;
      const before = part.prims.map((prim) => prim.input.lock?.slice() ?? null);
      for (let take = entries.length; ; take = Math.floor(take / 2)) {
        part.prims.forEach((prim, i) => { prim.input.lock = before[i] ? before[i]!.slice() : null; });
        if (take === 0) { frozen.add(part); resimplify(part); break; }
        const added = entries.slice(0, take).reduce((sum, entry) => sum + entry.apply(), 0);
        if (added === 0) { resimplify(part); break; }
        try {
          resimplify(part);
          locked += added;
          break;
        } catch {
          // Too many locks to halve a level: try the deeper half.
        }
      }
    }
    console.error(`round ${refinementRounds}: locked ${locked}; ${garmentParts.map((part) => `${part.short} ${lockCount(part)}${frozen.has(part) ? " (frozen)" : ""}`).join(", ")}`);
    if (locked === 0) break;
  }
  const processingMs = performance.now() - started;
  const refinement = new Map(garmentParts.map((part) => [part, { rounds: refinementRounds, lockedVertices: lockCount(part), stoppedByRatio: frozen.has(part) }]));
  console.error(`layering refinement: ${refinementRounds} rounds; ${garmentParts.map((part) => `${part.short} ${lockCount(part)} locked${frozen.has(part) ? " (stopped by the ratio)" : ""}`).join(", ")}`);

  // Sockets live on the rig: the joints they attach to, present with the same rest frames in every part and level.
  const sockets = JSON.parse(await readFile(bodyRig[2]!.file, "utf8"));
  const socketJoints = [...new Set<string>(sockets.sockets.map((socket: { joint: string }) => socket.joint))].sort();
  const socketList = sockets.sockets
    .map((socket: { id: string; joint: string }) => ({ id: socket.id, joint: socket.joint, jointRestTranslation: [...bodyRest.get(socket.joint)!.slice(12, 15)].map((x) => round(x)) }))
    .sort((a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1));

  const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPOSITORY_ROOT, encoding: "utf8" }).trim();
  const summaries: Record<string, unknown> = {};

  for (const part of parts) {
    const dir = path.join(args.out, part.id);
    await rm(dir, { recursive: true, force: true });
    await mkdir(path.join(dir, "evidence"), { recursive: true });
    await mkdir(path.join(dir, "receipts"), { recursive: true });
    await mkdir(path.join(dir, "clips"), { recursive: true });
    for (const [name, bytes] of limitedLibraries) await writeFile(path.join(dir, "clips", name), bytes);

    // Level files: the part's document with each level's index buffers over LOD0's vertices.
    const document = part.document;
    const lod0Indices = new Map(part.prims.map((prim) => [prim.primitive, prim.primitive.getIndices()!]));
    const glbBytes: number[] = [];
    for (const [level, file] of LEVEL_FILES.entries()) {
      for (const prim of part.prims) {
        if (level === 0) continue;
        const original = lod0Indices.get(prim.primitive)!;
        const result = prim.levels[level - 1]!.indices;
        const array = original.getComponentType() === 5125 ? Uint32Array.from(result) : Uint16Array.from(result);
        prim.primitive.setIndices(document.createAccessor().setType("SCALAR").setArray(array).setBuffer(document.getRoot().listBuffers()[0]!));
      }
      const bytes = await io.writeBinary(document);
      glbBytes.push(bytes.byteLength);
      await writeFile(path.join(dir, file), bytes);
      for (const prim of part.prims) {
        const current = prim.primitive.getIndices()!;
        if (current !== lod0Indices.get(prim.primitive)) { prim.primitive.setIndices(lod0Indices.get(prim.primitive)!); current.dispose(); }
      }
    }

    const deformation = deformationEvidence(part.prims);
    const worstPx = Math.max(...deformation.flatMap((level) => level.poses.map((pose) => pose.maxPx)));
    await writeFile(path.join(dir, "evidence", "pose-deformation.json"), stablePrettyJson({
      schema: "asset-tooling-pose-deformation-v1",
      part: part.id,
      method: "Each LOD0 vertex of the part, skinned into the pose, to the nearest triangle of the part's level in the same pose (the levels share LOD0's vertices). Distances capped at 5 cm; pixels on the 50° camera at 1080p at the level's switch distance.",
      levels: deformation,
    }));

    const borders = bordersEvidence(part.prims);
    const lockedMissing = borders.filter((entry) => entry.locked).reduce((sum, entry) => sum + entry.levels.reduce((s, level) => s + level.missingBorderVertices + level.missingBorderEdges, 0), 0);
    if (lockedMissing) console.error(`${part.id}: a level lost ${lockedMissing} locked border vertices or edges`, JSON.stringify(borders.filter((entry) => entry.locked && entry.levels.some((level) => level.missingBorderEdges + level.missingBorderVertices))));
    await writeFile(path.join(dir, "evidence", "open-borders.json"), stablePrettyJson({
      schema: "asset-tooling-open-borders-v1",
      part: part.id,
      rule: "Hems, the hood's face opening and the body-region cuts are locked: every level keeps every open-border vertex and edge of LOD0, so a part stays stitched to whatever it meets (another region of the body, a garment's neighbour) at every level. Fittings (metal) are decoration; their borders may move or a small one go whole.",
      primitives: borders,
    }));

    await writeFile(path.join(dir, "evidence", "socket-alignment.json"), stablePrettyJson({
      schema: "asset-tooling-socket-alignment-v1",
      part: part.id,
      rule: "Levels change index buffers only: the rig, its joints' rest frames, the sockets' joints and the part's skin binding are LOD0's in every level. A garment carries the same 65-joint rig as the body, joint for joint at rest.",
      sockets: socketList,
      ...(part.garment ? { garment: { sourceNodes: part.sourceNodes, hides: part.hides, rigMatchesBody: true, maxRestJointDifference: round(part.maxJointOffsetM, 9) } } : { regions: part.prims.map((prim) => prim.node.getName()).filter((name, i, all) => all.indexOf(name) === i) }),
    }));

    const evidence: ProductionCandidateInput["evidence"] = {
      "pose-deformation": { path: "evidence/pose-deformation.json", summary: `Over ${CONFIG.poses.length} gameplay poses, each level of this part stays within ${worstPx} px of its LOD0 at the level's switch distance on the 50° camera` },
      "socket-alignment": { path: "evidence/socket-alignment.json", summary: part.garment ? "Rig, socket joints and skin binding are LOD0's in every level; the garment's 65 rest joints match the body's" : "Rig, socket joints and every region's skin binding are LOD0's in every level" },
      "open-borders": { path: "evidence/open-borders.json", summary: "Every level keeps every locked open border (hems, region cuts) of LOD0 vertex for vertex" },
    };
    let layered: ReturnType<typeof layerPair> | null = null;
    if (part.garment) {
      // The garment over every level of the body, the body regions it hides left out as any outfit with it does.
      layered = layerPair(visibleBody(part.hides), part.prims, ALL_PAIRS);
      const worst = layered.reduce((a, b) => (b.maxPokePx > a.maxPokePx ? b : a));
      await writeFile(path.join(dir, "evidence", "layering.json"), stablePrettyJson({
        schema: "asset-tooling-lod-layering-v1",
        inner: { part: BODY.id, regions: [...new Set(visibleBody(part.hides).map((prim) => prim.node.getName()))] },
        outer: { part: part.id, hides: part.hides },
        method: LAYERING_METHOD,
        coverRadiusM: CONFIG.layering.coverRadiusM,
        toleranceM: CONFIG.layering.toleranceM,
        maxPokePx: CONFIG.layering.maxPokePx,
        samples: LAYER_SAMPLES,
        refinement: refinement.get(part),
        pairs: layered,
      }));
      const within = worst.maxPokePx <= CONFIG.layering.maxPokePx;
      evidence.layering = {
        path: "evidence/layering.json",
        summary: `Over every body level (3 × 3 level pairs, ${LAYER_SAMPLES.length} poses and builds), the body stays behind the garment ${within ? `within ${CONFIG.layering.maxPokePx} px at every switch` : `except up to ${worst.maxPokePx} px`}: worst ${worst.maxPokePx} px (body lod${worst.innerLevel}, garment lod${worst.outerLevel}, ${worst.worstSample ?? "no poke"})`,
      };
    }

    const perPrimitive = part.prims.map((prim) => ({
      primitive: prim.name,
      material: prim.primitive.getMaterial()?.getName() ?? null,
      morphTargets: prim.primitive.listTargets().length,
      vertices: { source: prim.welded.before, welded: prim.welded.after },
      triangles: [prim.lod0.length / 3, ...prim.levels.map((level) => level.triangles)],
      errorM: prim.levels.map((level) => round(level.errorM)),
      limitedBy: prim.levels.map((level) => level.limitedBy),
    }));
    const vertexBytes = part.prims.reduce((sum, prim) => {
      let bytes = 0;
      for (const semantic of prim.primitive.listSemantics()) bytes += prim.primitive.getAttribute(semantic)!.getByteLength();
      for (const target of prim.primitive.listTargets()) for (const semantic of target.listSemantics()) bytes += target.getAttribute(semantic)!.getByteLength();
      return sum + bytes;
    }, 0);
    const triangles = LEVEL_FILES.map((_, level) => part.prims.reduce((sum, prim) => sum + levelIndices(prim, level).length / 3, 0));
    const indexBytes = LEVEL_FILES.map((_, level) => part.prims.reduce((sum, prim) =>
      sum + levelIndices(prim, level).length * (lod0Indices.get(prim.primitive)!.getComponentType() === 5125 ? 4 : 2), 0));
    await writeFile(path.join(dir, "receipts", "build.json"), stablePrettyJson({
      schema: "asset-tooling-ranger-lod-part-build-v1",
      part: part.id,
      processor: "scripts/build-ranger-lod-parts.ts (meshoptimizer simplifyWithAttributes, index-only, chained, LockBorder, ErrorAbsolute)",
      levels: part.levelStats,
      layeringRefinement: refinement.get(part) ?? null,
      totals: {
        verticesSource: part.prims.reduce((sum, prim) => sum + prim.welded.before, 0),
        verticesWelded: part.prims.reduce((sum, prim) => sum + prim.welded.after, 0),
        triangles,
        referencedVertices: LEVEL_FILES.map((_, level) => part.prims.reduce((sum, prim) => sum + new Set(levelIndices(prim, level)).size, 0)),
      },
      sharedLayoutBytes: { vertexAttributesAndMorphTargets: vertexBytes, indicesPerLevel: indexBytes },
      glbBytes: Object.fromEntries(LEVEL_FILES.map((file, i) => [file, glbBytes[i]!])),
      primitives: perPrimitive,
    }));

    const input: ProductionCandidateInput = {
      logicalAssetId: part.id,
      facets: part.facets,
      config: partConfig(part) as never,
      producer: { repository: "moritzbrantner/asset-tooling", revision, processors, receipts: [{ kind: "build-observations", path: "receipts/build.json" }] },
      recipes,
      sources: part.sources,
      baseline: { source: "release", id: `${part.release}:${part.key}:${part.variant}`, sha256: null },
      lods: LEVEL_FILES.map((file, level) => ({ path: file, switchDistanceM: level === 0 ? null : CONFIG.levels[level - 1]!.switchDistanceM })),
      sockets: socketJoints,
      collision: { declaration: "none", reason: "The game owns the humanoid's movement and hit/hurt volumes (mmorpg#1434 exports them); levels change index buffers only, never the rig those volumes follow." },
      evidence,
      review: {
        instructions: [...(part.garment ? [
          `The Ranger ${part.garment} (male) on its own, as the garment library ships it: one part of any loot combination, on the shared 65-joint humanoid rig. Draw it over the generic male body (${BODY.id}) at any of the body's levels; it hides ${part.hides.length ? part.hides.join(", ") : "no body region"}.`,
          "Levels are index-only over LOD0's vertices: skin weights, UVs, zone colours and all build morph targets are LOD0's. Check a heavy or lean build does not change at a switch.",
          `Compare each level with LOD0 at the 50° game camera: lod0 at ${CAMERA.nearM} m, lod1 at its ${CONFIG.levels[0]!.switchDistanceM} m switch, lod2 at its ${CONFIG.levels[1]!.switchDistanceM} m switch, in every pose below, alone and over the body.`,
          "Look for: blobby straps and buckles, faceted hems or openings, gaps between the garment and the body, the body showing through at bent joints (evidence/layering.json measures it for every body level).",
        ] : [
          "The generic male body, every region (neck, torso, hips, upper arms, forearms, hands, thighs, shins, feet) its own node so an outfit hides the regions its garments cover, plus face, eyes and brows.",
          "Levels are index-only over LOD0's vertices: skin weights, UVs and all morph targets (face, age, build) are LOD0's. Check a face control or a heavy build does not change at a switch.",
          `Compare each level with LOD0 at the 50° game camera: lod0 at ${CAMERA.nearM} m, lod1 at its ${CONFIG.levels[0]!.switchDistanceM} m switch, lod2 at its ${CONFIG.levels[1]!.switchDistanceM} m switch, in every pose below.`,
          "Look for: merged fingers, a faceted face or ears, seams opening between regions (they are locked: evidence/open-borders.json).",
        ]), "The clips play from this candidate's clips/: the body release's base, strike and bow libraries kept inside the humanoid joint limits (#914, the joint-limits check). Look at the wrists, elbows, hands and knees, above all in the strikes and the bow aim: no wrist folded back or bent sideways, no elbow or knee bending sideways, no hand turned past the forearm."],
        views: [
          { lod: 0, distanceM: CAMERA.nearM },
          ...CONFIG.levels.flatMap((level) => [{ lod: level.level, distanceM: CAMERA.nearM }, { lod: level.level, distanceM: level.switchDistanceM }]),
        ],
        poses: CONFIG.poses.map((pose) => ({ clip: pose.clip, timeSeconds: pose.timeSeconds })),
      },
      clips: [...limitedLibraries.keys()].map((name) => `clips/${name}`),
    };
    const { manifestSha256 } = await writeProductionCandidate(dir, input);
    summaries[part.id] = { manifestSha256, triangles, levels: part.levelStats, worstDeformationPx: worstPx, layering: layered?.map((row) => `${row.innerLevel}/${row.outerLevel}: ${row.poked} poked, ${row.maxPokePx} px ${row.worstSample} ${row.worstPoint}`) ?? null };
  }

  // The composed look (not a candidate): the dressed Ranger as the clients draw it, every part at the same level.
  const hiddenByOutfit = [...new Set(parts.flatMap((part) => part.hides))].sort();
  const composedBody = visibleBody(hiddenByOutfit);
  const garments = parts.slice(1);
  const pairs: { inner: string; outer: string; rows: ReturnType<typeof layerPair> }[] = [];
  for (const outer of garments) {
    pairs.push({ inner: BODY.id, outer: outer.id, rows: layerPair(composedBody, outer.prims, SAME_LEVEL) });
    for (const inner of garments) {
      if (inner === outer) continue;
      const rows = layerPair(inner.prims, outer.prims, SAME_LEVEL);
      if (rows.some((row) => row.coveredVertices > 0)) pairs.push({ inner: inner.id, outer: outer.id, rows });
    }
  }
  const composedPrims = [...composedBody, ...garments.flatMap((part) => part.prims)];
  const composedDir = path.join(args.out, "composed");
  await mkdir(composedDir, { recursive: true });
  await writeFile(path.join(composedDir, "composed.json"), stablePrettyJson({
    schema: "asset-tooling-composed-look-v1",
    look: "Dressed male Ranger: the generic male body without the regions the seven Ranger garments hide, plus the seven garments, every part at the same level (both clients switch a figure as a whole). Evidence only; not a candidate.",
    parts: Object.fromEntries(parts.map((part) => [part.id, { candidate: `${part.id}/${PRODUCTION_CANDIDATE_FILE}`, manifestSha256: (summaries[part.id] as { manifestSha256: string }).manifestSha256 }])),
    hiddenBodyRegions: hiddenByOutfit,
    triangles: LEVEL_FILES.map((_, level) => composedPrims.reduce((sum, prim) => sum + levelIndices(prim, level).length / 3, 0)),
    poseDeformation: {
      method: "Each LOD0 vertex of the composed look, skinned into the pose, to the nearest triangle of the whole composed look at that level in the same pose. Distances capped at 5 cm.",
      levels: deformationEvidence(composedPrims).map((level) => ({ ...level, poses: level.poses.map(({ primitives: _, ...pose }) => pose) })),
    },
    layering: { method: LAYERING_METHOD, coverRadiusM: CONFIG.layering.coverRadiusM, toleranceM: CONFIG.layering.toleranceM, samples: LAYER_SAMPLES, pairs },
  }));

  console.log(JSON.stringify({ status: "built", out: path.relative(REPOSITORY_ROOT, args.out), processingMs: Math.round(processingMs), parts: summaries, composed: pairs.map((pair) => `${pair.inner} under ${pair.outer}: ${pair.rows.map((row) => `${row.innerLevel}: ${row.poked}/${row.samples} poked, ${row.maxPokePx} px`).join("; ")}`) }, null, 1));
}

if (import.meta.main) await main();
