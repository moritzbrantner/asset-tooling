// Vegetation ambient motion (#145, docs/vegetation-motion.md): a recipe that declares how a plant sways and turns it
// into what the runtime owner already evaluates — render-engine's foliage wind (`FoliageWind` with
// `WindWeights::Attribute`, three-lighting's `FoliageWind` with `weights: 'attribute'`). The recipe writes or checks the
// `_WIND` vertex attribute (x bend weight, y leaf flutter, z phase in 0..1, w 0, normalized UNSIGNED_BYTE) and returns
// the owner preset, its units and conservative motion bounds. It never evaluates or bakes motion itself: render-engine
// is the evaluator, and its motion is not periodic, so a baked loop is reported unsupported rather than approximated.

import type { Accessor, Document, Primitive } from "@gltf-transform/core";
import { seededUnit } from "./seeded.ts";

export const VEGETATION_MOTION_SCHEMA = "vegetation-motion-v1";
/** The runtime contract the preset is written for. */
export const VEGETATION_MOTION_OWNER = "render-engine/foliage-wind";
/** The seed slot cosmetic phases draw from, apart from every other slot (and from game RNG, which never reads it). */
export const VEGETATION_PHASE_SLOT = 145;

const UNSIGNED_BYTE = 5121;
const FLOAT = 5126;

/** Where `_WIND` comes from: written from the height profile, or the source's own authored weights, kept as they are. */
export type VegetationWeightSource = "height-profile" | "authored";

export interface VegetationMotionRecipe {
  schemaVersion: 1;
  /** Plant height (m): where render-engine's main bend is full and where the height profile's weight reaches 1. */
  height: number;
  /** Amplitudes in metres at wind strength 1, as render-engine's `FoliageWind` takes them. */
  sway: number;
  branch: number;
  flutter: number;
  /** Scales every amplitude: 0 is the static/off variant (the rest pose), 1 the declared motion. */
  amplitude: number;
  weights: VegetationWeightSource;
  /** The height profile (ignored, and must be absent, with `authored` weights). */
  profile?: {
    /** Bend weight = (height over the plant's foot / `height`) ^ stiffness: 1 linear, 2 a stiff foot (render-engine's main bend). */
    stiffness: number;
    /** Flutter weight on cut-out (MASK/BLEND) materials; opaque materials never flutter. */
    leafFlutter: number;
  };
  /** Explicit cosmetic seed (unsigned 32-bit). */
  seed: number;
  /** How far plants' phases spread, 0 (lockstep) to 1 (a full cycle). */
  phaseVariation: number;
  /** The strongest wind the bounds must hold for (`Wind::strength`, render-engine's 1 is a fresh breeze) and its gust factor. */
  bounds: { maxStrength: number; maxGustStrength: number };
}

/** A grass/leaf default: render-engine's `FoliageWind::grass` amplitudes for a 0.6 m plant, a stiff foot, half-spread phases. */
export const GRASS_MOTION: Readonly<VegetationMotionRecipe> = Object.freeze({
  schemaVersion: 1,
  height: 0.6,
  sway: 0.12,
  branch: 0.02,
  flutter: 0.012,
  amplitude: 1,
  weights: "height-profile",
  profile: Object.freeze({ stiffness: 2, leafFlutter: 1 }),
  seed: 145,
  phaseVariation: 0.5,
  bounds: Object.freeze({ maxStrength: 1, maxGustStrength: 0.6 }),
}) as Readonly<VegetationMotionRecipe>;

const KEYS = ["schemaVersion", "height", "sway", "branch", "flutter", "amplitude", "weights", "profile", "seed", "phaseVariation", "bounds"];

function finite(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${name} must be a finite number`);
  if (value < min || value > max) throw new Error(`${name} must be within ${min}..${max}, got ${value}`);
  return value;
}

function exactKeys(value: unknown, name: string, allowed: readonly string[], required: readonly string[]) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${name} must be an object`);
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(`${name} has unsupported field ${key}`);
  for (const key of required) if (!(key in value)) throw new Error(`${name} is missing ${key}`);
  return value as Record<string, unknown>;
}

/** Validates every control before anything is written; returns a normalized copy. */
export function validateVegetationMotionRecipe(input: unknown): VegetationMotionRecipe {
  const r = exactKeys(input, "recipe", KEYS, KEYS.filter((k) => k !== "profile"));
  if (r.schemaVersion !== 1) throw new Error(`unsupported vegetation-motion schemaVersion ${String(r.schemaVersion)}`);
  if (r.weights !== "height-profile" && r.weights !== "authored") throw new Error("weights must be height-profile or authored");
  let profile: VegetationMotionRecipe["profile"];
  if (r.weights === "height-profile") {
    const p = exactKeys(r.profile, "profile", ["stiffness", "leafFlutter"], ["stiffness", "leafFlutter"]);
    profile = { stiffness: finite(p.stiffness, "profile.stiffness", 0.25, 4), leafFlutter: finite(p.leafFlutter, "profile.leafFlutter", 0, 1) };
  } else if (r.profile !== undefined) {
    throw new Error("profile applies only to height-profile weights");
  }
  if (typeof r.seed !== "number" || !Number.isInteger(r.seed) || r.seed < 0 || r.seed > 0xffffffff) throw new Error("seed must be an unsigned 32-bit integer");
  const b = exactKeys(r.bounds, "bounds", ["maxStrength", "maxGustStrength"], ["maxStrength", "maxGustStrength"]);
  return {
    schemaVersion: 1,
    height: finite(r.height, "height", 0.01, 100),
    sway: finite(r.sway, "sway", 0, 5),
    branch: finite(r.branch, "branch", 0, 1),
    flutter: finite(r.flutter, "flutter", 0, 0.5),
    amplitude: finite(r.amplitude, "amplitude", 0, 1),
    weights: r.weights,
    ...(profile ? { profile } : {}),
    seed: r.seed,
    phaseVariation: finite(r.phaseVariation, "phaseVariation", 0, 1),
    bounds: { maxStrength: finite(b.maxStrength, "bounds.maxStrength", 0, 4), maxGustStrength: finite(b.maxGustStrength, "bounds.maxGustStrength", 0, 4) },
  };
}

/** FNV-1a over the UTF-8 bytes of an identity, as an unsigned 32-bit number. */
function fnv1a(identity: string) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(identity)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return hash;
}

/**
 * A cosmetic phase in [0, phaseVariation) for a stable presentation identity (a scatter instance's id, or a plant's
 * `mesh/primitive/plant` key): it depends only on the seed and the identity, never on load order, frame partitioning,
 * prior seeks or game RNG, so equal declared inputs give an equal phase.
 */
export function vegetationPhase(seed: number, identity: string, phaseVariation: number) {
  if (!identity) throw new Error("a phase needs a non-empty identity");
  return seededUnit(seed, VEGETATION_PHASE_SLOT, fnv1a(identity)) * phaseVariation;
}

/** The plants of a primitive: its vertices' connected components through the triangles, ordered by first vertex. */
function plantsOf(primitive: Primitive, count: number) {
  const parent = Int32Array.from({ length: count }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; }
    return i;
  };
  const indices = primitive.getIndices()?.getArray();
  const corners = indices ? indices.length : count;
  for (let t = 0; t + 2 < corners; t += 3) {
    const a = find(indices ? indices[t]! : t);
    for (const c of [1, 2]) {
      const b = find(indices ? indices[t + c]! : t + c);
      if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
    }
  }
  const plant = new Int32Array(count);
  const order = new Map<number, number>();
  for (let v = 0; v < count; v += 1) {
    const root = find(v);
    if (!order.has(root)) order.set(root, order.size);
    plant[v] = order.get(root)!;
  }
  return { plant, plants: order.size };
}

function checkAuthoredWind(name: string, wind: Accessor | null, count: number) {
  if (!wind) throw new Error(`${name} has no _WIND: authored weights need one on every primitive`);
  if (wind.getType() !== "VEC4" || wind.getCount() !== count) throw new Error(`${name}'s _WIND must be a VEC4 per vertex`);
  const array = wind.getArray()!;
  if (wind.getComponentType() === UNSIGNED_BYTE ? !wind.getNormalized() : wind.getComponentType() !== FLOAT) {
    throw new Error(`${name}'s _WIND must be normalized UNSIGNED_BYTE (or FLOAT before packing)`);
  }
  if (wind.getComponentType() === FLOAT) for (const value of array) finite(value, `${name}'s _WIND`, 0, 1);
}

export interface VegetationMotionResult {
  /** The descriptor block (`vegetation-motion-v1`) a kit piece carries. */
  motion: ReturnType<typeof vegetationMotionFields>;
  /** Plants found per mesh (connected components), whose phases the height profile spreads. */
  plants: Record<string, number>;
}

/**
 * Applies a recipe to a plant document: with `height-profile` weights writes `_WIND` on every primitive (normalized
 * bytes; positions, normals, indices and materials untouched); with `authored` weights checks the source's own
 * `_WIND` and keeps it. Meshes need unique non-empty names, the stable identity phases derive from.
 */
export function applyVegetationMotion(document: Document, input: unknown): VegetationMotionResult {
  const recipe = validateVegetationMotionRecipe(input);
  const meshes = document.getRoot().listMeshes();
  const names = new Set<string>();
  for (const mesh of meshes) {
    const name = mesh.getName();
    if (!name || names.has(name)) throw new Error(`every mesh needs a unique non-empty name for stable phases, got ${JSON.stringify(name)}`);
    names.add(name);
  }
  const plants: Record<string, number> = {};
  const writes: [Primitive, Uint8Array][] = [];
  for (const mesh of meshes) {
    plants[mesh.getName()] = 0;
    mesh.listPrimitives().forEach((primitive, p) => {
      const name = `${mesh.getName()}/${p}`;
      const position = primitive.getAttribute("POSITION");
      if (!position) throw new Error(`${name} has no POSITION`);
      const count = position.getCount();
      if (recipe.weights === "authored") return checkAuthoredWind(name, primitive.getAttribute("_WIND"), count);
      const { stiffness, leafFlutter } = recipe.profile!;
      const { plant, plants: n } = plantsOf(primitive, count);
      plants[mesh.getName()] += n;
      const foot = new Float64Array(n).fill(Infinity);
      const xyz = [0, 0, 0];
      for (let v = 0; v < count; v += 1) {
        position.getElement(v, xyz);
        finite(xyz[1], `${name} POSITION`, -1e6, 1e6);
        foot[plant[v]!] = Math.min(foot[plant[v]!]!, xyz[1]!);
      }
      const phase = Array.from({ length: n }, (_, i) => vegetationPhase(recipe.seed, `${name}/${i}`, recipe.phaseVariation));
      const alpha = primitive.getMaterial()?.getAlphaMode() ?? "OPAQUE";
      const flutter = alpha === "OPAQUE" ? 0 : leafFlutter;
      const bytes = new Uint8Array(4 * count);
      for (let v = 0; v < count; v += 1) {
        position.getElement(v, xyz);
        const h = Math.min(1, Math.max(0, (xyz[1]! - foot[plant[v]!]!) / recipe.height));
        bytes.set([Math.round(255 * h ** stiffness), Math.round(255 * flutter), Math.round(255 * phase[plant[v]!]!), 0], 4 * v);
      }
      writes.push([primitive, bytes]);
    });
  }
  // Everything validated: only now write.
  const buffer = document.getRoot().listBuffers()[0] ?? document.createBuffer();
  for (const [primitive, bytes] of writes) {
    const accessor = document.createAccessor().setType("VEC4").setArray(bytes).setNormalized(true).setBuffer(buffer);
    const old = primitive.getAttribute("_WIND");
    primitive.setAttribute("_WIND", accessor);
    if (old && old.listParents().every((parent) => parent === document.getRoot())) old.dispose();
  }
  return { motion: vegetationMotionFields(recipe), plants };
}

/**
 * The owner preset and its record: render-engine's `FoliageWind` fields (metres at strength 1, scaled by `amplitude`)
 * with `_WIND` weights, the units, how the owner varies phase, the loop policy and the conservative bounds margin.
 */
export function vegetationMotionFields(input: unknown) {
  const recipe = validateVegetationMotionRecipe(input);
  const a = recipe.amplitude;
  const foliageWind = { sway: recipe.sway * a, height: recipe.height, branch: recipe.branch * a, flutter: recipe.flutter * a, weights: "attribute" as const };
  return {
    schema: VEGETATION_MOTION_SCHEMA,
    owner: VEGETATION_MOTION_OWNER,
    foliageWind,
    static: a === 0 || (recipe.sway === 0 && recipe.branch === 0 && recipe.flutter === 0),
    attribute: {
      name: "_WIND",
      encoding: "VEC4 normalized UNSIGNED_BYTE",
      rule: recipe.weights === "authored"
        ? "authored: the source's own weights, kept"
        : `x (height over the plant's foot / ${recipe.height} m)^${recipe.profile!.stiffness}, y ${recipe.profile!.leafFlutter} on cut-out materials and 0 on opaque ones, z the plant's phase, w 0`,
    },
    units: { length: "metre (glTF +Y up, mesh space)", time: "second", amplitudes: "metres at Wind::strength 1" },
    phase: {
      seed: recipe.seed,
      slot: VEGETATION_PHASE_SLOT,
      variation: recipe.phaseVariation,
      identity: "mesh name / primitive index / plant (connected component, by first vertex); scatter instances by id (vegetationPhase)",
    },
    // render-engine's motion runs at fixed incommensurate rates (main bend 1.3, branch 3.1, flutter 9.7 rad/s) under
    // travelling gust noise: it has no period, so there is no loop seam and no baked clip to sample (#145).
    loop: { periodic: false, baked: { supported: false, reason: "render-engine's foliage wind is aperiodic (fixed 1.3/3.1/9.7 rad/s rates plus gust noise); sample it at runtime" } },
    bounds: { ...recipe.bounds, margin: vegetationMotionMargin(foliageWind, recipe.bounds) },
  };
}

/**
 * The farthest any vertex can move (m) under render-engine's `wind::displace` at the declared strongest wind: the lean
 * (at most `sway` times the gusting strength, as every weight and the height factor are at most 1), the branch bob
 * (along `dir / 2 + up`, length at most √1.25) and the flutter (along the unit normal). Grow a static box by it on
 * every side so moving leaves are not culled by their rest bounds.
 */
export function vegetationMotionMargin(wind: { sway: number; branch: number; flutter: number }, bounds: { maxStrength: number; maxGustStrength: number }) {
  const strength = bounds.maxStrength * (1 + bounds.maxGustStrength);
  return strength * (wind.sway + Math.sqrt(1.25) * wind.branch + wind.flutter);
}

/** A static box grown by the motion margin on every side. */
export function vegetationMotionBounds(min: readonly number[], max: readonly number[], margin: number) {
  return { min: min.map((v) => v - margin), max: max.map((v) => v + margin) };
}
