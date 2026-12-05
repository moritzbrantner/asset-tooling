// Production candidate manifest (#895): binds a submitted asset candidate to its exact bytes for human review in the
// Production Studio (moenarch-games/mmorpg#1431, review service #1432). docs/production-candidates.md describes it.
//
// A candidate is one directory: its level-of-detail GLBs, optional collision/evidence/receipt files and the
// `candidate.json` this module writes. Everything a reviewer sees as fact is measured from the bytes (triangle and
// vertex counts, materials, bounds, skins, sockets), and `verifyProductionCandidate` re-derives the whole manifest from
// the directory and the manifest's declared inputs, so changed bytes, edited counts or a swapped profile fail closed.
// The manifest is evidence for review, never approval: approval and integration belong to the review service and the
// consuming game.
import path from "node:path";
import { lstat, readFile, writeFile } from "node:fs/promises";
import { NodeIO, type Document } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { canonicalJson, stablePrettyJson } from "./canonical.js";
import { sha256Bytes, sha256Text } from "./hash.js";
import {
  COLLISION_SHAPES,
  COLLISION_SPACES,
  TECHNICAL_CHECKS,
  composeProcessingProfile,
  processingProfileSha256,
  type ProcessingProfile,
  type TechnicalCheck,
} from "./processing-profiles.js";
import { assertPortableRelativePath, resolveSpecPath } from "./schema.js";
import { formatViolation, jointLimitViolations, readJointLimits, restRotations } from "./humanoid-joint-limits.js";

export const PRODUCTION_CANDIDATE_KIND = "asset-tooling.production-candidate";
export const PRODUCTION_CANDIDATE_FILE = "candidate.json";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

const SHA256 = /^[0-9a-f]{64}$/;
const GIT_REVISION = /^[0-9a-f]{40}$/;
const LOGICAL_ID = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const KEBAB = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const MEDIA_TYPES: Record<string, string> = {
  ".glb": "model/gltf-binary",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
};
const RECEIPT_KINDS = ["generation-receipt", "processing-receipt", "build-observations"] as const;
const BASELINE_SOURCES = ["release", "candidate"] as const;

export type CandidateLodInput = { path: string; switchDistanceM: number | null };
export type CollisionProxyInput = { id: string; shape: string; space: string; target: string; geometry: JsonObject };
export type ProductionCandidateInput = {
  logicalAssetId: string;
  facets: string[];
  /** Free-form processing configuration; `waivers` maps a technical check id to the reason it is waived. */
  config: JsonObject;
  producer: {
    repository: string;
    revision: string;
    processors: { id: string; version: string }[];
    receipts: { kind: string; path: string }[];
  };
  /** Repository-relative recipe and configuration files with their SHA-256 (see `hashRepositoryFiles`). */
  recipes: { path: string; sha256: string }[];
  sources: { role: string; sha256: string; mediaType: string }[];
  /** The accepted asset (a release entry) or earlier candidate this one replaces; null for a new asset. */
  baseline: { source: string; id: string; sha256: string | null } | null;
  lods: CandidateLodInput[];
  sockets: string[];
  collision: { declaration: "proxies"; path: string | null; proxies: CollisionProxyInput[] } | { declaration: "none"; reason: string };
  evidence: Record<string, { path: string; summary: string }>;
  review: { instructions: string[]; views: { lod: number; distanceM: number }[]; poses: { clip: string; timeSeconds: number }[] };
  /**
   * Clip libraries (GLBs) the candidate carries and the reviewer plays on it (#914): artifacts with role `clip-library`,
   * measured by the `joint-limits` check. Optional; a manifest records it only when there are any.
   */
  clips?: string[];
};

export type ProductionCandidate = ReturnType<typeof buildManifest>;

function fail(message: string): never {
  throw new Error(`production candidate: ${message}`);
}

function plain(value: unknown, location: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(`${location} must be an object`);
  return value as Record<string, unknown>;
}

function exactKeys(value: unknown, keys: readonly string[], location: string): Record<string, unknown> {
  const object = plain(value, location);
  for (const key of Object.keys(object)) if (!keys.includes(key)) fail(`${location} has unknown field '${key}'`);
  for (const key of keys) if (!Object.hasOwn(object, key)) fail(`${location} is missing '${key}'`);
  return object;
}

function matching(value: unknown, pattern: RegExp, location: string): string {
  if (typeof value !== "string" || !pattern.test(value)) fail(`${location} must match ${pattern}`);
  return value;
}

function text(value: unknown, location: string): string {
  if (typeof value !== "string" || value.trim().length === 0) fail(`${location} must be a non-empty string`);
  return value;
}

function finite(value: unknown, location: string, minimum = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum) fail(`${location} must be a finite number >= ${minimum}`);
  return value;
}

function oneOf<T extends string>(value: unknown, options: readonly T[], location: string): T {
  if (!options.includes(value as T)) fail(`${location} must be one of ${options.join(", ")}`);
  return value as T;
}

function list<T>(value: unknown, location: string, item: (entry: unknown, at: string) => T): T[] {
  if (!Array.isArray(value)) fail(`${location} must be an array`);
  return value.map((entry, index) => item(entry, `${location}[${index}]`));
}

function unique<T>(values: T[], key: (value: T) => string, location: string): T[] {
  const keys = values.map(key);
  if (new Set(keys).size !== keys.length) fail(`${location} must not repeat`);
  return values;
}

const round3 = (value: number) => Math.round(value * 1000) / 1000 + 0;

/** SHA-256 of repository-relative recipe/config files, for `ProductionCandidateInput.recipes`. */
export async function hashRepositoryFiles(repositoryRoot: string, paths: readonly string[]) {
  const recipes = [];
  for (const file of [...paths].sort()) {
    const portable = assertPortableRelativePath(file, "recipe path");
    recipes.push({ path: portable, sha256: sha256Bytes(await readFile(resolveSpecPath(repositoryRoot, portable))) });
  }
  return recipes;
}

async function regularFile(directory: string, portable: string, location: string): Promise<Buffer> {
  assertPortableRelativePath(portable, location);
  let prefix = directory;
  for (const segment of portable.split("/")) {
    prefix = path.join(prefix, segment);
    let metadata;
    try {
      metadata = await lstat(prefix);
    } catch {
      fail(`${location} '${portable}' is missing`);
    }
    if (metadata.isSymbolicLink()) fail(`${location} '${portable}' must not contain symbolic links`);
  }
  const absolute = resolveSpecPath(directory, portable);
  if (!(await lstat(absolute)).isFile()) fail(`${location} '${portable}' must be a regular file`);
  return readFile(absolute);
}

function mediaType(portable: string): string {
  const type = MEDIA_TYPES[path.posix.extname(portable).toLowerCase()];
  if (!type) fail(`artifact '${portable}' has an unsupported extension; expected one of ${Object.keys(MEDIA_TYPES).join(", ")}`);
  return type;
}

type Measured = {
  triangles: number;
  vertices: number;
  materials: string[];
  opaque: number;
  cutout: number;
  bounds: { min: number[]; max: number[] };
  skins: number;
  joints: number;
  animations: string[];
  nodes: Set<string>;
};

/**
 * Bind-pose bounds of every mesh node in world space. A skinned mesh is placed by its joints and inverse bind matrices,
 * as glTF draws it (its node transform is ignored), which also undoes quantisation folded into the inverse binds.
 */
function bounds(document: Document) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const point = [0, 0, 0], joints = [0, 0, 0, 0], weights = [0, 0, 0, 0];
  const apply = (m: ArrayLike<number>, p: number[]) => [0, 1, 2].map((k) => m[k]! * p[0]! + m[4 + k]! * p[1]! + m[8 + k]! * p[2]! + m[12 + k]!);
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    const skin = node.getSkin();
    const binds = skin?.listJoints().map((joint, index) => ({
      world: joint.getWorldMatrix(),
      inverse: skin.getInverseBindMatrices()?.getElement(index, new Array(16)) ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    }));
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute("POSITION");
      const jointAttribute = primitive.getAttribute("JOINTS_0"), weightAttribute = primitive.getAttribute("WEIGHTS_0");
      for (let i = 0; i < (position?.getCount() ?? 0); i += 1) {
        position!.getElement(i, point);
        let world: number[];
        if (binds && jointAttribute && weightAttribute) {
          jointAttribute.getElement(i, joints);
          weightAttribute.getElement(i, weights);
          world = [0, 0, 0];
          for (let k = 0; k < 4; k += 1) {
            if (!weights[k]) continue;
            const bind = binds[joints[k]!]!;
            const skinned = apply(bind.world, apply(bind.inverse, point));
            for (let c = 0; c < 3; c += 1) world[c]! += weights[k]! * skinned[c]!;
          }
        } else world = apply(m, point);
        for (let k = 0; k < 3; k += 1) {
          min[k] = Math.min(min[k]!, world[k]!);
          max[k] = Math.max(max[k]!, world[k]!);
        }
      }
    }
  }
  if (!Number.isFinite(min[0]!)) fail("a level has no mesh geometry");
  return { min: min.map(round3), max: max.map(round3) };
}

function measure(document: Document): Measured {
  const root = document.getRoot();
  let vertices = 0, triangles = 0;
  for (const mesh of root.listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const count = primitive.getAttribute("POSITION")?.getCount() ?? 0;
    if (primitive.getMode() !== 4) fail(`mesh '${mesh.getName()}' has a non-triangle primitive`);
    vertices += count;
    triangles += (primitive.getIndices()?.getCount() ?? count) / 3;
  }
  const materials = root.listMaterials();
  const joints = new Set(root.listSkins().flatMap((skin) => skin.listJoints()));
  return {
    triangles,
    vertices,
    materials: materials.map((material) => material.getName()).sort(),
    opaque: materials.filter((material) => material.getAlphaMode() === "OPAQUE").length,
    cutout: materials.filter((material) => material.getAlphaMode() !== "OPAQUE").length,
    bounds: bounds(document),
    skins: root.listSkins().length,
    joints: joints.size,
    animations: root.listAnimations().map((animation) => animation.getName()).sort(),
    nodes: new Set(root.listNodes().map((node) => node.getName())),
  };
}

function normalizeInput(value: unknown): ProductionCandidateInput {
  const fields = ["logicalAssetId", "facets", "config", "producer", "recipes", "sources", "baseline", "lods", "sockets", "collision", "evidence", "review"];
  const input = exactKeys(value, Object.hasOwn(plain(value, "input"), "clips") ? [...fields, "clips"] : fields, "input");
  const producer = exactKeys(input.producer, ["repository", "revision", "processors", "receipts"], "producer");
  const collision = plain(input.collision, "collision");
  const review = exactKeys(input.review, ["instructions", "views", "poses"], "review");
  const config = plain(input.config, "config") as JsonObject;
  return {
    logicalAssetId: matching(input.logicalAssetId, LOGICAL_ID, "logicalAssetId"),
    facets: list(input.facets, "facets", (entry, at) => text(entry, at)),
    config: JSON.parse(canonicalJson(config)),
    producer: {
      repository: matching(producer.repository, REPOSITORY, "producer.repository"),
      revision: matching(producer.revision, GIT_REVISION, "producer.revision"),
      processors: unique(
        list(producer.processors, "producer.processors", (entry, at) => {
          const processor = exactKeys(entry, ["id", "version"], at);
          return { id: text(processor.id, `${at}.id`), version: text(processor.version, `${at}.version`) };
        }),
        (processor) => processor.id,
        "producer.processors ids",
      ).sort((a, b) => (a.id < b.id ? -1 : 1)),
      receipts: unique(
        list(producer.receipts, "producer.receipts", (entry, at) => {
          const receipt = exactKeys(entry, ["kind", "path"], at);
          return { kind: oneOf(receipt.kind, RECEIPT_KINDS, `${at}.kind`), path: assertPortableRelativePath(receipt.path, `${at}.path`) };
        }),
        (receipt) => receipt.path,
        "producer.receipts paths",
      ).sort((a, b) => (a.path < b.path ? -1 : 1)),
    },
    recipes: unique(
      list(input.recipes, "recipes", (entry, at) => {
        const recipe = exactKeys(entry, ["path", "sha256"], at);
        return { path: assertPortableRelativePath(recipe.path, `${at}.path`), sha256: matching(recipe.sha256, SHA256, `${at}.sha256`) };
      }),
      (recipe) => recipe.path,
      "recipes paths",
    ).sort((a, b) => (a.path < b.path ? -1 : 1)),
    sources: list(input.sources, "sources", (entry, at) => {
      const source = exactKeys(entry, ["role", "sha256", "mediaType"], at);
      return { role: matching(source.role, KEBAB, `${at}.role`), sha256: matching(source.sha256, SHA256, `${at}.sha256`), mediaType: text(source.mediaType, `${at}.mediaType`) };
    }),
    baseline:
      input.baseline === null
        ? null
        : (() => {
            const baseline = exactKeys(input.baseline, ["source", "id", "sha256"], "baseline");
            return {
              source: oneOf(baseline.source, BASELINE_SOURCES, "baseline.source"),
              id: text(baseline.id, "baseline.id"),
              sha256: baseline.sha256 === null ? null : matching(baseline.sha256, SHA256, "baseline.sha256"),
            };
          })(),
    lods: list(input.lods, "lods", (entry, at) => {
      const lod = exactKeys(entry, ["path", "switchDistanceM"], at);
      return {
        path: assertPortableRelativePath(lod.path, `${at}.path`),
        switchDistanceM: lod.switchDistanceM === null ? null : finite(lod.switchDistanceM, `${at}.switchDistanceM`),
      };
    }),
    sockets: unique(list(input.sockets, "sockets", (entry, at) => text(entry, at)), (socket) => socket, "sockets").sort(),
    collision:
      collision.declaration === "none"
        ? { declaration: "none", reason: text(exactKeys(collision, ["declaration", "reason"], "collision").reason, "collision.reason") }
        : (() => {
            const proxies = exactKeys(collision, ["declaration", "path", "proxies"], "collision");
            if (proxies.declaration !== "proxies") fail("collision.declaration must be 'proxies' or 'none'");
            return {
              declaration: "proxies" as const,
              path: proxies.path === null ? null : assertPortableRelativePath(proxies.path, "collision.path"),
              proxies: unique(
                list(proxies.proxies, "collision.proxies", (entry, at) => {
                  const proxy = exactKeys(entry, ["id", "shape", "space", "target", "geometry"], at);
                  return {
                    id: matching(proxy.id, KEBAB, `${at}.id`),
                    shape: oneOf(proxy.shape, COLLISION_SHAPES, `${at}.shape`),
                    space: oneOf(proxy.space, COLLISION_SPACES, `${at}.space`),
                    target: text(proxy.target, `${at}.target`),
                    geometry: JSON.parse(canonicalJson(plain(proxy.geometry, `${at}.geometry`))),
                  };
                }),
                (proxy) => proxy.id,
                "collision.proxies ids",
              ).sort((a, b) => (a.id < b.id ? -1 : 1)),
            };
          })(),
    evidence: Object.fromEntries(
      Object.entries(plain(input.evidence, "evidence"))
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, entry]) => {
          const evidence = exactKeys(entry, ["path", "summary"], `evidence.${key}`);
          return [key, { path: assertPortableRelativePath(evidence.path, `evidence.${key}.path`), summary: text(evidence.summary, `evidence.${key}.summary`) }];
        }),
    ),
    review: {
      instructions: list(review.instructions, "review.instructions", (entry, at) => text(entry, at)),
      views: list(review.views, "review.views", (entry, at) => {
        const view = exactKeys(entry, ["lod", "distanceM"], at);
        return { lod: finite(view.lod, `${at}.lod`), distanceM: finite(view.distanceM, `${at}.distanceM`) };
      }),
      poses: list(review.poses, "review.poses", (entry, at) => {
        const pose = exactKeys(entry, ["clip", "timeSeconds"], at);
        return { clip: text(pose.clip, `${at}.clip`), timeSeconds: finite(pose.timeSeconds, `${at}.timeSeconds`) };
      }),
    },
    ...(input.clips === undefined
      ? {}
      : { clips: unique(list(input.clips, "clips", (entry, at) => assertPortableRelativePath(entry, at)), (clip) => clip, "clips").sort() }),
  };
}

/**
 * The `joint-limits` check (#914): every rotation key of the candidate's clips (its levels' animations and its clip
 * libraries) on the shared humanoid rig stays inside `assets/descriptors/humanoid.ranger.joint-limits.json`. A rig
 * without every joint the table limits is not the humanoid's, and passes. Rest rotations are LOD0's joints (the
 * skeleton the clips play on), else the clip library's own nodes.
 */
function jointLimitsFailure(levels: Document[], clips: Document[]): string | null {
  const table = readJointLimits();
  const names = new Set(levels[0]!.getRoot().listNodes().map((node) => node.getName()));
  if (!Object.keys(table.joints).every((joint) => names.has(joint))) return null;
  const rig = restRotations(levels[0]!);
  const violations = [...levels, ...clips].flatMap((document) =>
    jointLimitViolations(document, table, { rest: new Map<string, readonly number[]>([...restRotations(document), ...rig]) }));
  if (!violations.length) return null;
  const clipsOver = new Set(violations.map((violation) => violation.clip)).size;
  const worst = [...violations].sort((a, b) => b.excessDegrees - a.excessDegrees).slice(0, 3).map(formatViolation);
  return `${violations.length} keys in ${clipsOver} clips exceed the humanoid joint limits, e.g. ${worst.join("; ")}`;
}

function runChecks(profile: ProcessingProfile, input: ProductionCandidateInput, levels: Measured[], jointLimits: () => string | null) {
  const failures: Record<TechnicalCheck, () => string | null> = {
    "joint-limits": jointLimits,
    "lod-order": () => levels.some((level, index) => index > 0 && level.triangles > levels[index - 1]!.triangles) ? "a level has more triangles than the one before" : null,
    "lod-reduction": () => {
      const index = levels.findIndex((level, i) => i > 0 && level.triangles > levels[i - 1]!.triangles * profile.lod.minReductionPerLevel);
      return index < 0 ? null : `lod${index} keeps more than half of lod${index - 1}'s triangles`;
    },
    "lod-unsupported": () => (levels.length > 1 ? `the profile has no levels of detail (${profile.lod.unsupported.map((entry) => entry.reason).join("; ")})` : null),
    "material-names-stable": () => {
      const names = new Set(levels[0]!.materials);
      const index = levels.findIndex((level) => level.materials.some((name) => !names.has(name)));
      return index < 0 ? null : `lod${index} uses a material lod0 does not have`;
    },
    "material-limits": () => {
      const { maxOpaque, maxCutout } = profile.materials;
      const level = levels[0]!;
      if (maxOpaque !== null && level.opaque > maxOpaque) return `${level.opaque} opaque materials exceed ${maxOpaque}`;
      if (maxCutout !== null && level.cutout > maxCutout) return `${level.cutout} cut-out materials exceed ${maxCutout}`;
      return null;
    },
    "no-animation": () => (levels.some((level) => level.skins > 0 || level.animations.length > 0) ? "a level has skins or animations" : null),
    "skin-present": () => {
      const index = levels.findIndex((level) => level.skins === 0 || level.joints !== levels[0]!.joints);
      return index < 0 ? null : `lod${index} has no skin or a different joint count than lod0`;
    },
    "sockets-present": () => {
      if (input.sockets.length === 0) return "the profile requires sockets and none are declared";
      for (const [index, level] of levels.entries()) {
        const missing = input.sockets.find((socket) => !level.nodes.has(socket));
        if (missing) return `lod${index} has no socket node '${missing}'`;
      }
      return null;
    },
    "collision-declared": () => {
      const { requirement } = profile.collision;
      if (input.collision.declaration === "none") return requirement === "required" ? "the profile requires collision proxies" : null;
      return input.collision.proxies.length === 0 ? "collision declares proxies but lists none" : null;
    },
    "collision-shapes": () => {
      if (input.collision.declaration === "none") return null;
      const bad = input.collision.proxies.find((proxy) => !profile.collision.shapes.includes(proxy.shape as never) || !profile.collision.spaces.includes(proxy.space as never));
      return bad ? `proxy '${bad.id}' uses ${bad.shape} in ${bad.space}, outside the profile's shapes/spaces` : null;
    },
  };
  const waivers = input.config.waivers === undefined ? {} : plain(input.config.waivers, "config.waivers");
  for (const [check, reason] of Object.entries(waivers)) {
    if (!profile.checks.includes(check as TechnicalCheck)) fail(`config.waivers names '${check}', which is not one of this profile's checks (${profile.checks.join(", ")})`);
    text(reason, `config.waivers.${check}`);
  }
  return profile.checks.map((id) => {
    if (!TECHNICAL_CHECKS.includes(id)) fail(`unknown technical check '${id}'`);
    const waived = waivers[id];
    const failure = failures[id]();
    if (typeof waived === "string") return { id, status: "waived" as const, reason: waived };
    if (failure !== null) fail(`technical check '${id}' failed: ${failure}`);
    return { id, status: "pass" as const, reason: null };
  });
}

function buildManifest(input: ProductionCandidateInput, profile: ProcessingProfile, artifacts: { path: string; role: string; mediaType: string; sha256: string; byteLength: number }[], levels: Measured[], lodInputs: CandidateLodInput[], jointLimits: () => string | null) {
  const sortedArtifacts = [...artifacts].sort((a, b) => (a.path < b.path ? -1 : 1));
  return {
    schemaVersion: 1 as const,
    kind: PRODUCTION_CANDIDATE_KIND,
    logicalAssetId: input.logicalAssetId,
    candidateSha256: sha256Text(canonicalJson({ logicalAssetId: input.logicalAssetId, artifacts: sortedArtifacts })),
    producer: {
      ...input.producer,
      receipts: input.producer.receipts.map((receipt) => ({ ...receipt, sha256: sortedArtifacts.find((artifact) => artifact.path === receipt.path)!.sha256 })),
    },
    recipes: input.recipes,
    sources: input.sources,
    profile: {
      facets: profile.facets,
      sha256: processingProfileSha256(profile),
      constraints: profile,
      config: input.config,
      configSha256: sha256Text(canonicalJson(input.config)),
    },
    baseline: input.baseline,
    frames: { coordinateSystem: "right-handed-y-up", unit: "meter", origins: profile.origins },
    artifacts: sortedArtifacts,
    lods: levels.map((level, index) => ({
      level: index,
      path: lodInputs[index]!.path,
      switchDistanceM: lodInputs[index]!.switchDistanceM,
      triangles: level.triangles,
      vertices: level.vertices,
      materials: level.materials,
      bounds: level.bounds,
    })),
    rig: { skins: levels[0]!.skins, joints: levels[0]!.joints, animations: levels[0]!.animations, sockets: input.sockets },
    ...(input.clips?.length ? { clips: input.clips } : {}),
    // Candidate proxies are review evidence for comparison with the game's own shapes; the game keeps collider authority.
    collision: { authority: "game", ...input.collision },
    evidence: input.evidence,
    technicalChecks: runChecks(profile, input, levels, jointLimits),
    review: input.review,
  };
}

/** Measure a candidate directory and build its manifest. Throws when a file is missing or a technical check fails. */
export async function createProductionCandidate(directory: string, value: ProductionCandidateInput) {
  const input = normalizeInput(value);
  const profile = composeProcessingProfile(input.facets);
  if (input.lods.length === 0) fail("lods must list at least lod0");
  if (profile.evidence.some((key) => !Object.hasOwn(input.evidence, key))) {
    fail(`the profile requires evidence ${profile.evidence.filter((key) => !Object.hasOwn(input.evidence, key)).join(", ")}`);
  }
  const roles = new Map<string, string>();
  const claim = (portable: string, role: string) => {
    if (portable === PRODUCTION_CANDIDATE_FILE) fail(`'${PRODUCTION_CANDIDATE_FILE}' cannot be an artifact`);
    if (roles.has(portable)) fail(`artifact '${portable}' is listed twice`);
    roles.set(portable, role);
  };
  for (const lod of input.lods) claim(lod.path, "lod");
  if (input.collision.declaration === "proxies" && input.collision.path !== null) claim(input.collision.path, "collision");
  for (const evidence of Object.values(input.evidence)) if (!roles.has(evidence.path)) claim(evidence.path, "evidence");
  for (const receipt of input.producer.receipts) claim(receipt.path, "receipt");
  for (const clip of input.clips ?? []) claim(clip, "clip-library");
  const bytes = new Map<string, Buffer>();
  const artifacts = [];
  for (const [portable, role] of roles) {
    const content = await regularFile(directory, portable, `${role} artifact`);
    bytes.set(portable, content);
    artifacts.push({ path: portable, role, mediaType: mediaType(portable), sha256: sha256Bytes(content), byteLength: content.byteLength });
  }
  // Real candidates carry quantised attributes and KTX2 textures; reading them needs only the extension definitions.
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const levels: Measured[] = [];
  const documents: Document[] = [];
  for (const lod of input.lods) {
    if (mediaType(lod.path) !== "model/gltf-binary") fail(`lod '${lod.path}' must be a .glb`);
    documents.push(await io.readBinary(new Uint8Array(bytes.get(lod.path)!)));
    levels.push(measure(documents.at(-1)!));
  }
  const clips: Document[] = [];
  for (const clip of input.clips ?? []) {
    if (mediaType(clip) !== "model/gltf-binary") fail(`clip library '${clip}' must be a .glb`);
    clips.push(await io.readBinary(new Uint8Array(bytes.get(clip)!)));
  }
  return buildManifest(input, profile, artifacts, levels, input.lods, () => jointLimitsFailure(documents, clips));
}

/** The manifest's exact file bytes; its SHA-256 is the identity a review binds to. */
export function productionCandidateBytes(manifest: ProductionCandidate): string {
  return stablePrettyJson(manifest);
}

export function productionCandidateManifestSha256(manifest: ProductionCandidate): string {
  return sha256Text(productionCandidateBytes(manifest));
}

/** Write `candidate.json` into the directory, leaving an identical file untouched. Returns the manifest and its SHA-256. */
export async function writeProductionCandidate(directory: string, input: ProductionCandidateInput) {
  const manifest = await createProductionCandidate(directory, input);
  const content = productionCandidateBytes(manifest);
  const target = path.join(directory, PRODUCTION_CANDIDATE_FILE);
  const existing = await readFile(target, "utf8").catch(() => null);
  if (existing !== content) await writeFile(target, content);
  return { manifest, manifestSha256: sha256Text(content) };
}

function firstDifference(expected: unknown, actual: unknown, at = "$"): string {
  if (canonicalJson(expected) === canonicalJson(actual)) return "";
  if (typeof expected === "object" && expected !== null && typeof actual === "object" && actual !== null) {
    for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
      const found = firstDifference((expected as Record<string, unknown>)[key], (actual as Record<string, unknown>)[key], `${at}.${key}`);
      if (found) return found;
    }
  }
  return at;
}

/**
 * Verify a candidate directory: every artifact's bytes match the recorded SHA-256 and length, the manifest file is in
 * its canonical form, and re-deriving the manifest from the same inputs reproduces it exactly. Returns the manifest
 * and its SHA-256; throws on any mismatch, missing file or failing check.
 */
export async function verifyProductionCandidate(directory: string, options: { repositoryRoot?: string } = {}) {
  const raw = await readFile(path.join(directory, PRODUCTION_CANDIDATE_FILE), "utf8").catch(() => fail(`'${PRODUCTION_CANDIDATE_FILE}' is missing`));
  let recorded: Record<string, any>;
  try {
    recorded = JSON.parse(raw);
  } catch (error) {
    fail(`'${PRODUCTION_CANDIDATE_FILE}' is not JSON: ${(error as Error).message}`);
  }
  if (recorded.schemaVersion !== 1 || recorded.kind !== PRODUCTION_CANDIDATE_KIND) fail(`'${PRODUCTION_CANDIDATE_FILE}' is not a ${PRODUCTION_CANDIDATE_KIND} v1 manifest`);
  if (raw !== stablePrettyJson(recorded)) fail(`'${PRODUCTION_CANDIDATE_FILE}' is not in canonical form`);
  for (const artifact of list(recorded.artifacts, "artifacts", (entry, at) => plain(entry, at))) {
    const content = await regularFile(directory, String(artifact.path), "artifact");
    if (content.byteLength !== artifact.byteLength || sha256Bytes(content) !== artifact.sha256) {
      fail(`artifact '${artifact.path}' does not match its recorded sha256/byteLength`);
    }
  }
  if (options.repositoryRoot !== undefined) {
    for (const recipe of list(recorded.recipes, "recipes", (entry, at) => plain(entry, at))) {
      const [actual] = await hashRepositoryFiles(options.repositoryRoot, [String(recipe.path)]);
      if (actual!.sha256 !== recipe.sha256) fail(`recipe '${recipe.path}' does not match its recorded sha256`);
    }
  }
  const derived = await createProductionCandidate(directory, productionCandidateInput(recorded));
  const difference = firstDifference(derived, recorded);
  if (difference) fail(`manifest field ${difference} does not match what the candidate's bytes and inputs produce`);
  return { manifest: derived, manifestSha256: sha256Text(raw) };
}

/** The declared inputs a manifest was built from, for re-deriving it (or building a new revision from it). */
export function productionCandidateInput(recorded: Record<string, any>): ProductionCandidateInput {
  return {
    logicalAssetId: recorded.logicalAssetId,
    facets: recorded.profile?.facets,
    config: recorded.profile?.config,
    producer: {
      repository: recorded.producer?.repository,
      revision: recorded.producer?.revision,
      processors: recorded.producer?.processors,
      receipts: (recorded.producer?.receipts ?? []).map((receipt: any) => ({ kind: receipt.kind, path: receipt.path })),
    },
    recipes: recorded.recipes,
    sources: recorded.sources,
    baseline: recorded.baseline,
    lods: (recorded.lods ?? []).map((lod: any) => ({ path: lod.path, switchDistanceM: lod.switchDistanceM })),
    sockets: recorded.rig?.sockets,
    collision: (() => {
      const { authority: _authority, ...collision } = recorded.collision ?? {};
      return collision;
    })(),
    evidence: recorded.evidence,
    review: recorded.review,
    ...(recorded.clips === undefined ? {} : { clips: recorded.clips }),
  };
}
