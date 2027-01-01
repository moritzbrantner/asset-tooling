#!/usr/bin/env bun
// Submit new and changed release entries to the hosted Production Studio (#906, docs/production-studio-submission.md).
// The `Publish rolling releases` workflow runs it for every release it rebuilt:
//
//   bun scripts/production-studio-submit.ts previous <release> <file>
//       Keeps the live release's bundle manifest (its entries' hashes) before the publish replaces it; `{}` when the
//       release has none yet.
//   bun scripts/production-studio-submit.ts submit <release> [--previous <file>] [--bundle <dir>] [--entries <list>]
//       [--work <dir>] [--summary <file>] [--github-ref <owner/repo#n>] [--dry-run]
//       [--repository <owner/repo> [--against <release>-v<N>]]
//       Compares the published bundle (or --bundle, a build output holding the tar and descriptor.json) with
//       --previous, builds a production-candidate-v1 (docs/production-candidates.md) for each new or changed entry
//       with the release's facets (review/production-studio/releases.json), verifies it and submits it: a new task
//       for a new asset, a revision (`based_on`) of the asset's task for a changed one, nothing when the task's latest
//       revision already holds the same bytes. --entries `*` takes every entry, or a comma-separated list of logical
//       asset IDs, whether changed or not (a manual dispatch). A kit that another repository publishes
//       (scripts/publish-kit.sh) names it with --repository, and its build before this one with --against.
//       --dry-run builds and verifies, reads the studio when a token is set, and uploads nothing.
//   bun scripts/production-studio-submit.ts submit-candidates <dir or candidate.json>... [--summary <file>] [--github-ref <owner/repo#n>]
//       [--dry-run]
//       Submits candidate directories a producer already built (e.g. review/ranger-lod-parts/*, #907) the same way:
//       each is verified against its files and recipes first, and its manifest's baseline is the studio baseline.
//
// A release profile may name the model its pieces are worn on per variant (`reference`, #1622); both commands add it
// to the studio manifest beside the candidate, for the studio's ghost layer, without touching the candidate itself.
//
// `--github-ref owner/repo#number` (moenarch-games/mmorpg#1669) names the issue or pull request the studio posts reviewer
// decisions and comments on: both commands set it as `github_ref` on every manifest they submit or revise (never part of
// the review identity), and relink the task (`PUT …/tasks/{t}/github`) when a submission is a no-op and the task's link
// differs. Without the flag nothing is sent; a studio that predates the field is answered without it.
//
// PRODUCTION_STUDIO_URL (e.g. https://moenarch.com/production-studio) and PRODUCTION_STUDIO_TOKEN (the
// `asset-tooling` producer token) name the studio; PRODUCTION_STUDIO_PROJECT defaults to `mmorpg`. The token is only
// ever sent as a bearer header, never printed. The automation never approves: approval stays a reviewer's decision.
import path from "node:path";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { NodeIO, type Document } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import { canonicalJson, stablePrettyJson } from "../src/canonical.js";
import { sha256Bytes } from "../src/hash.js";
import { composeProcessingProfile, type EvidenceKey } from "../src/processing-profiles.js";
import { alphaCoverage, measurableAlphaCoverage } from "./alpha-coverage.ts";
import { measurablePoseDeformation, poseDeformation } from "./pose-deformation.ts";
import {
  PRODUCTION_CANDIDATE_FILE,
  hashRepositoryFiles,
  verifyProductionCandidate,
  writeProductionCandidate,
  type ProductionCandidateInput,
} from "../src/production-candidate.js";
import { readReleaseData } from "./release-data.ts";

const ROOT = path.resolve(import.meta.dir, "..");
const TOOLING_REPO = process.env.GITHUB_REPOSITORY ?? "moritzbrantner/asset-tooling";
export const PROFILES_FILE = "review/production-studio/releases.json";
const SCRIPT = "scripts/production-studio-submit.ts";
/** The studio's manifest schema (mmorpg docs/PRODUCTION_STUDIO.md). */
export const STUDIO_SCHEMA = "production-studio/candidate/1";
/**
 * The studio binds a revision to a game revision. These candidates carry no game geometry export, so nothing in the
 * review depends on one; a constant keeps the review identity a function of the candidate's bytes alone.
 */
export const GAME_REVISION = "unbound: no game geometry export";
/** Switch-distance hints of levels 1 and 2 (docs/levels-of-detail.md). */
export const LOD_SWITCH_M = [15, 35];
const LOGICAL_ID = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const LEVEL_VARIANT = /^(?:(.+)[.-])?lod([1-9])$/;
/** Evidence that compares simplified levels with LOD0: with LOD0 alone there is nothing to compare. */
const LEVEL_EVIDENCE: readonly EvidenceKey[] = ["pose-deformation", "alpha-coverage", "deformation-range"];

// ---------------------------------------------------------------------------------------------------------------
// Change detection

/** One entry of an asset bundle's manifest.json (scripts/pack-asset-bundle.ts). */
export type BundleEntry = {
  key: string;
  variant: string;
  path: string;
  sha256: string;
  source?: { kind?: string };
  resources?: { sha256: string }[];
  attachments?: { sha256: string }[];
};
export type BundleManifest = { assets?: BundleEntry[] };

/** A logical asset: one key and base variant, with its levels of detail (`lod1`, `<variant>.lod1`, `<variant>-lod1`). */
export type LogicalAsset = {
  id: string;
  key: string;
  variant: string;
  kind: string;
  levels: BundleEntry[];
  /** SHA-256 over every level's entry, resource and attachment hashes: equal fingerprints mean equal bytes. */
  fingerprint: string;
};

/** The logical asset ID of a key and base variant: the key for `default`, else `<key>.<variant>`. */
export function logicalAssetId(key: string, variant: string): string {
  return variant === "default" ? key : `${key}.${variant}`;
}

/** An entry's own hash and its resources' and attachments' (audio and descriptor entries may lack some). */
function entryFingerprint(entry: BundleEntry) {
  return {
    variant: entry.variant,
    sha256: entry.sha256 ?? null,
    resources: (entry.resources ?? []).map((resource) => resource.sha256 ?? null).sort(),
    attachments: (entry.attachments ?? []).map((attachment) => attachment.sha256 ?? null).sort(),
  };
}

/** Group a bundle's entries into logical assets, levels in order, sorted by ID. */
export function logicalAssets(manifest: BundleManifest): LogicalAsset[] {
  const groups = new Map<string, { key: string; variant: string; levels: Map<number, BundleEntry> }>();
  for (const entry of manifest.assets ?? []) {
    const level = LEVEL_VARIANT.exec(entry.variant);
    const variant = level ? (level[1] ?? "default") : entry.variant;
    const id = logicalAssetId(entry.key, variant);
    const group = groups.get(id) ?? { key: entry.key, variant, levels: new Map() };
    const index = level ? Number(level[2]) : 0;
    if (group.levels.has(index)) throw new Error(`bundle entry ${entry.key} ${entry.variant} repeats level ${index} of ${id}`);
    group.levels.set(index, entry);
    groups.set(id, group);
  }
  return [...groups]
    .map(([id, group]) => {
      const levels = [...group.levels].sort(([a], [b]) => a - b).map(([, entry]) => entry);
      return {
        id,
        key: group.key,
        variant: group.variant,
        kind: levels[0]!.source?.kind ?? "scene",
        levels,
        fingerprint: sha256Bytes(canonicalJson(levels.map(entryFingerprint))),
      };
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export type Change = { asset: LogicalAsset; status: "new" | "changed" | "selected"; previous: LogicalAsset | null };

/**
 * The assets to submit: those new or changed since `previous`, or the `select`ed ones (`*` or IDs) whatever their
 * state. `removed` lists assets the previous build had and this one lacks; the studio keeps their tasks.
 */
export function changedAssets(previous: BundleManifest, current: BundleManifest, select: "changed" | "*" | string[] = "changed") {
  const before = new Map(logicalAssets(previous).map((asset) => [asset.id, asset]));
  const now = logicalAssets(current);
  if (Array.isArray(select)) {
    const missing = select.filter((id) => !now.some((asset) => asset.id === id));
    if (missing.length) throw new Error(`--entries names ${missing.join(", ")}, which the bundle does not hold`);
  }
  const changes: Change[] = [];
  for (const asset of now) {
    const old = before.get(asset.id) ?? null;
    const status = old === null ? "new" : old.fingerprint !== asset.fingerprint ? "changed" : null;
    const chosen = select === "changed" ? status !== null : select === "*" || select.includes(asset.id);
    if (chosen) changes.push({ asset, status: status ?? "selected", previous: old });
  }
  const removed = [...before.keys()].filter((id) => !now.some((asset) => asset.id === id)).sort();
  return { changes, removed };
}

// ---------------------------------------------------------------------------------------------------------------
// Plan

/**
 * How a release's pieces attach to the figure that wears them (#911), when not by `socket.*` nodes of their own: the
 * piece's nodes a figure socket or joint binds it by (a hairstyle's `Head` joint, which the figure's `head.hair` socket
 * lands on; an item's `grip` frame) and one sentence saying so. These nodes are the candidate's sockets.
 */
export type Attachment = { nodes: string[]; rule: string };
/**
 * The model a release's pieces are reviewed on (#1622), per bundle variant: the body a garment is worn on, as a GLB in
 * this repository (`path`) named by its logical asset ID. The submission adds it to the studio manifest as a
 * `reference/<asset>.glb` artifact and names it in `review_config.reference`; the studio draws it as a translucent ghost
 * under the piece, posed by the piece's skeleton. It is context only: never part of the candidate manifest, its hash or
 * its checks.
 */
export type Reference = { asset: string; path: string };
export type ReleaseProfile = { facets: string[]; attachment?: Attachment; reference?: Record<string, Reference> } | { unsupported: string };
export type ProfileFile = { note?: string; releases: Record<string, ReleaseProfile> };
/** Where a reference model lands among a studio manifest's artifacts. */
export const REFERENCE_DIR = "reference";

/** Throws on a release with neither facets nor an unsupported reason, a malformed attachment or reference. */
export function checkProfiles(data: ProfileFile): ProfileFile {
  for (const [release, profile] of Object.entries(data.releases ?? {})) {
    if ("facets" in profile) {
      composeProcessingProfile(profile.facets);
      for (const [variant, reference] of Object.entries((profile.reference ?? {}) as Record<string, Partial<Reference>>)) {
        if (typeof reference?.asset !== "string" || !LOGICAL_ID.test(reference.asset)) throw new Error(`${PROFILES_FILE}: ${release}'s ${variant} reference needs a logical asset ID`);
        const file = reference.path;
        if (typeof file !== "string" || !file.endsWith(".glb") || path.isAbsolute(file) || file.split("/").includes("..")) {
          throw new Error(`${PROFILES_FILE}: ${release}'s ${variant} reference needs a repository-relative .glb path`);
        }
      }
      const attachment = profile.attachment as Partial<Attachment> | undefined;
      if (attachment === undefined) continue;
      const nodes = attachment.nodes;
      if (!Array.isArray(nodes) || nodes.length === 0 || nodes.some((node) => typeof node !== "string" || node === "") || new Set(nodes).size !== nodes.length) {
        throw new Error(`${PROFILES_FILE}: ${release}'s attachment needs distinct, non-empty node names`);
      }
      if (typeof attachment.rule !== "string" || attachment.rule === "") throw new Error(`${PROFILES_FILE}: ${release}'s attachment needs a rule`);
      if (!profile.facets.includes("modular-equipment")) throw new Error(`${PROFILES_FILE}: ${release} declares an attachment without the modular-equipment facet`);
    } else if (typeof (profile as { unsupported?: unknown }).unsupported !== "string") throw new Error(`${PROFILES_FILE}: ${release} needs facets or an unsupported reason`);
  }
  return data;
}

export async function readProfiles(root = ROOT): Promise<ProfileFile> {
  return checkProfiles(JSON.parse(await readFile(path.join(root, PROFILES_FILE), "utf8")) as ProfileFile);
}

export type PlanItem =
  | { id: string; change: Change; action: "candidate"; facets: string[]; attachment?: Attachment; reference?: Reference }
  | { id: string; change: Change; action: "unsupported"; reason: string };

/** What happens to each change: a candidate with the release's facets, or an explicit reason it is not reviewable. */
export function submissionPlan(release: string, changes: Change[], profiles: ProfileFile): PlanItem[] {
  const profile = profiles.releases[release];
  return changes.map((change): PlanItem => {
    const id = change.asset.id;
    if (!profile) return { id, change, action: "unsupported", reason: `${release} has no review profile in ${PROFILES_FILE}` };
    if ("unsupported" in profile) return { id, change, action: "unsupported", reason: profile.unsupported };
    if (change.asset.kind !== "scene") return { id, change, action: "unsupported", reason: `a ${change.asset.kind} entry, not a model` };
    if (!LOGICAL_ID.test(id)) return { id, change, action: "unsupported", reason: `'${id}' is not a valid candidate logical asset ID (${LOGICAL_ID})` };
    const reference = profile.reference?.[change.asset.variant];
    return { id, change, action: "candidate", facets: profile.facets, ...(profile.attachment ? { attachment: profile.attachment } : {}), ...(reference ? { reference } : {}) };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Studio manifest and decision

export type StudioRef = { name: string; sha256: string; bytes: number; media_type?: string };
export type StudioCheck = { name: string; status: "pass" | "fail"; detail?: string };
export type StudioManifest = {
  schema: string;
  asset: string;
  candidate: StudioRef;
  artifacts: StudioRef[];
  game_revision: string;
  review_config: Record<string, unknown>;
  baseline?: string;
  technical: StudioCheck[];
  /** The issue or pull request reviewer decisions are posted on (mmorpg#1669); kept on the task, not in its identity. */
  github_ref?: string;
};
export type StudioTask = { id: number; asset: string; state: string; revision: number; github_ref?: string };

const GITHUB_NAME = /^[A-Za-z0-9._-]{1,100}$/;

/** `value` when it is a GitHub issue or pull request as the studio takes it (`owner/repository#number`), else throws. */
export function parseGithubRef(value: string): string {
  const shape = /^([^/#]+)\/([^/#]+)#([1-9][0-9]{0,15})$/.exec(value);
  const name = (part: string) => GITHUB_NAME.test(part) && part !== "." && part !== "..";
  if (!shape || !name(shape[1]!) || !name(shape[2]!)) throw new Error(`--github-ref must be owner/repository#number, not '${value}'`);
  return value;
}

/** Marks an automatic waiver: a check the published bytes do not meet, recorded so the asset can still be reviewed. */
export const NOT_MET = "NOT MET (automatic submission #906, not a deliberate waiver): ";
export const NOT_CAPTURED = "Not captured: ";

/**
 * The studio's technical checks from a candidate manifest: a passing check passes; a check the automation had to
 * waive because the bytes do not meet it, and evidence it could not capture, fail, so approval stays blocked until a
 * producer fixes the asset or a person declares a deliberate waiver.
 */
export function studioChecks(candidate: { technicalChecks: { id: string; status: string; reason: string | null }[]; evidence: Record<string, { summary: string }> }): StudioCheck[] {
  const checks: StudioCheck[] = candidate.technicalChecks.map((check) => {
    if (check.status === "pass") return { name: check.id, status: "pass" };
    const reason = check.reason ?? "";
    return reason.startsWith(NOT_MET)
      ? { name: check.id, status: "fail", detail: reason.slice(NOT_MET.length) }
      : { name: check.id, status: "pass", detail: `waived: ${reason}` };
  });
  for (const [key, evidence] of Object.entries(candidate.evidence)) {
    if (evidence.summary.startsWith(NOT_CAPTURED)) checks.push({ name: `evidence:${key}`, status: "fail", detail: evidence.summary.slice(NOT_CAPTURED.length) });
  }
  return checks.sort((a, b) => (a.name < b.name ? -1 : 1));
}

export type Decision =
  | { kind: "new-task" }
  | { kind: "revision"; task: number; basedOn: number }
  | { kind: "unchanged"; task: number; revision: number };

const sameArtifacts = (a: StudioRef[], b: StudioRef[]) =>
  canonicalJson([...a].map(({ name, sha256 }) => ({ name, sha256 })).sort((x, y) => (x.name < y.name ? -1 : 1))) ===
  canonicalJson([...b].map(({ name, sha256 }) => ({ name, sha256 })).sort((x, y) => (x.name < y.name ? -1 : 1)));

// The studio returns checks as it stores them: sorted by name, an empty detail and an empty list left out.
const checkKey = (checks: StudioCheck[] | undefined) =>
  canonicalJson((checks ?? []).map(({ name, status, detail }) => ({ name, status, ...(detail ? { detail } : {}) })).sort((x, y) => (x.name < y.name ? -1 : 1)));
const sameChecks = (a: StudioCheck[] | undefined, b: StudioCheck[]) => checkKey(a) === checkKey(b);

/**
 * Where a manifest goes: a revision of the asset's newest task that still takes revisions, nothing when that task's
 * latest revision already holds these artifact bytes with the same technical checks, else a new task (also after a
 * rejection, which takes none). The same bytes with different checks (a corrected profile, #911) are a revision.
 */
export function studioDecision(tasks: StudioTask[], asset: string, latest: StudioManifest | null, manifest: StudioManifest): Decision {
  const task = tasks.filter((entry) => entry.asset === asset && entry.state !== "rejected").sort((a, b) => b.id - a.id)[0];
  if (!task) return { kind: "new-task" };
  if (latest && sameArtifacts(latest.artifacts, manifest.artifacts) && sameChecks(latest.technical, manifest.technical)) {
    return { kind: "unchanged", task: task.id, revision: task.revision };
  }
  return { kind: "revision", task: task.id, basedOn: task.revision };
}

// ---------------------------------------------------------------------------------------------------------------
// Studio client

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export class StudioError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** The producer API (mmorpg docs/PRODUCTION_STUDIO.md) with retries on network errors, 429 and 5xx. */
export class StudioClient {
  constructor(
    readonly baseUrl: string,
    private readonly token: string,
    readonly project = "mmorpg",
    private readonly fetchImpl: Fetch = fetch,
    private readonly attempts = 4,
    private readonly delayMs = 2000,
  ) {}

  private url(route: string) {
    return `${this.baseUrl.replace(/\/+$/, "")}/api/projects/${encodeURIComponent(this.project)}${route}`;
  }

  private async request(method: string, route: string, body?: Uint8Array | string, contentType?: string): Promise<{ status: number; json: any }> {
    let last: unknown;
    for (let attempt = 1; attempt <= this.attempts; attempt += 1) {
      try {
        const response = await this.fetchImpl(this.url(route), {
          method,
          headers: { authorization: `Bearer ${this.token}`, ...(contentType ? { "content-type": contentType } : {}) },
          body: body as BodyInit | undefined,
        });
        const text = await response.text();
        const json = text ? (() => { try { return JSON.parse(text); } catch { return { message: text.slice(0, 200) }; } })() : null;
        if (response.ok) return { status: response.status, json };
        const error = new StudioError(response.status, `${method} ${route}: ${response.status} ${json?.error ?? ""} ${json?.message ?? ""}`.trim());
        if (response.status !== 429 && response.status < 500) throw error;
        last = error;
      } catch (error) {
        if (error instanceof StudioError && error.status !== 429 && error.status < 500) throw error;
        last = error;
      }
      if (attempt < this.attempts) await Bun.sleep(this.delayMs * 2 ** (attempt - 1));
    }
    throw last instanceof Error ? last : new Error(String(last));
  }

  async tasks(asset: string): Promise<StudioTask[]> {
    return (await this.request("GET", `/tasks?asset=${encodeURIComponent(asset)}`)).json.tasks;
  }

  async latestManifest(task: number): Promise<StudioManifest | null> {
    const detail = (await this.request("GET", `/tasks/${task}`)).json;
    const revisions = (detail.revisions ?? []) as { number?: number; revision?: number; manifest: StudioManifest }[];
    return revisions.at(-1)?.manifest ?? null;
  }

  async putBlob(bytes: Uint8Array): Promise<void> {
    await this.request("PUT", `/blobs/${sha256Bytes(bytes)}`, bytes, "application/octet-stream");
  }

  async submit(manifest: StudioManifest): Promise<{ task: number; revision: number; duplicate: boolean }> {
    return (await this.request("POST", "/tasks", JSON.stringify(manifest), "application/json")).json;
  }

  async revise(task: number, basedOn: number, manifest: StudioManifest): Promise<{ task: number; revision: number; duplicate: boolean }> {
    return (await this.request("POST", `/tasks/${task}/revisions`, JSON.stringify({ based_on: basedOn, manifest }), "application/json")).json;
  }

  /** Links a task to a GitHub issue or pull request (mmorpg#1669). */
  async linkGithub(task: number, githubRef: string): Promise<void> {
    await this.request("PUT", `/tasks/${task}/github`, JSON.stringify({ github_ref: githubRef }), "application/json");
  }
}

/** A studio that predates `github_ref` (mmorpg#1669) refuses the unknown manifest field. */
export function refusesGithubRef(error: unknown): boolean {
  return error instanceof StudioError && (error.status === 400 || error.status === 422) && /unknown field `github_ref`/.test(error.message);
}

/** A studio that predates the link route answers it with 404 or 405. */
const lacksLinkRoute = (error: unknown) => error instanceof StudioError && (error.status === 404 || error.status === 405);

// ---------------------------------------------------------------------------------------------------------------
// Candidates

const io = () => new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });

/** One bundle level as a self-contained GLB: external buffers and textures embedded, meshopt compression decoded. */
async function levelGlb(bundleDir: string, entry: BundleEntry): Promise<Uint8Array> {
  await MeshoptDecoder.ready;
  const reader = io();
  const document = await reader.read(path.join(bundleDir, entry.path));
  for (const extension of document.getRoot().listExtensionsUsed()) {
    if (extension.extensionName === EXTMeshoptCompression.EXTENSION_NAME) extension.dispose();
  }
  const buffers = document.getRoot().listBuffers();
  for (const buffer of buffers.slice(1)) {
    for (const accessor of document.getRoot().listAccessors()) if (accessor.getBuffer() === buffer) accessor.setBuffer(buffers[0]!);
    buffer.dispose();
  }
  for (const buffer of document.getRoot().listBuffers()) buffer.setURI("");
  return reader.writeBinary(document);
}

const round = (value: number) => Math.round(value * 1e5) / 1e5 + 0;

function socketNodes(document: Document): string[] {
  return document.getRoot().listNodes().map((node) => node.getName()).filter((name) => name.startsWith("socket.")).sort();
}

function nodeFrames(document: Document, names: string[]) {
  const byName = new Map(document.getRoot().listNodes().map((node) => [node.getName(), node]));
  return names.map((name) => {
    const node = byName.get(name);
    return { node: name, worldTranslation: node ? node.getWorldTranslation().map(round) : null };
  });
}

/** Level evidence measured asynchronously before `evidenceFor` runs (alpha coverage transcodes the KTX2 textures). */
type Measured = Partial<Record<EvidenceKey, { content: unknown; summary: string; captured: boolean }>>;

/**
 * Evidence the automation can measure from the bytes, or an explicit statement that it is not captured: levels with
 * LOD0 alone have nothing to compare; socket and pivot frames are measured per level.
 */
function evidenceFor(key: EvidenceKey, levels: Document[], sockets: string[], attachment?: Attachment, measured?: Measured): { content: unknown; summary: string } {
  if (LEVEL_EVIDENCE.includes(key)) {
    if (levels.length === 1) return { content: { key, levels: 1, rule: "Only LOD0 ships: no simplified level deviates from the source." }, summary: "Only LOD0 ships: no simplified level to compare" };
    // A vegetation candidate's levels are rasterised against LOD0's cut-out coverage (measured before, it is async).
    const done = measured?.[key];
    if (done) return { content: done.content, summary: done.captured ? done.summary : `${NOT_CAPTURED}${done.summary}` };
    // #961: a skinned candidate's levels are measured against LOD0 in its own clips' poses.
    if (key === "pose-deformation" && measurablePoseDeformation(levels)) {
      const { content, summary, captured } = poseDeformation(levels, LOD_SWITCH_M);
      return { content, summary: captured ? summary : `${NOT_CAPTURED}${summary}` };
    }
    return { content: { key, levels: levels.length, captured: false }, summary: `${NOT_CAPTURED}${key} across ${levels.length} levels needs a capture the release build does not make (the Ranger pilot's scripts/build-ranger-lod-candidate.ts measures it per figure)` };
  }
  if (key === "socket-alignment" && attachment) {
    // A missing attach node is the `sockets-present` check's failure; its frame here is null.
    return {
      content: { key, attachment: { nodes: sockets, rule: attachment.rule }, levels: levels.map((document, level) => ({ level, nodes: nodeFrames(document, sockets) })) },
      summary: `attach node(s) ${sockets.join(", ")} measured in each of ${levels.length} level(s): ${attachment.rule}`,
    };
  }
  if (key === "socket-alignment") {
    if (sockets.length === 0) return { content: { key, sockets: [], captured: false }, summary: `${NOT_CAPTURED}socket-alignment: the levels carry no socket.* nodes` };
    return { content: { key, levels: levels.map((document, level) => ({ level, sockets: nodeFrames(document, sockets) })) }, summary: `${sockets.length} socket node(s) measured in each of ${levels.length} level(s)` };
  }
  // pivot-frames: the nodes LOD0's animations move, with their rest frames in every level.
  const animated = [...new Set(levels[0]!.getRoot().listAnimations().flatMap((animation) => animation.listChannels().map((channel) => channel.getTargetNode()?.getName() ?? "")))].filter(Boolean).sort();
  if (animated.length === 0) return { content: { key, pivots: [], captured: false }, summary: `${NOT_CAPTURED}pivot-frames: LOD0 animates no node` };
  return { content: { key, levels: levels.map((document, level) => ({ level, pivots: nodeFrames(document, animated) })) }, summary: `${animated.length} animated pivot node(s) measured in each of ${levels.length} level(s)` };
}

/** Box proxies a release descriptor declares for an entry key (`collisionProxies: [{center, size}]`), asset-local. */
export function descriptorBoxes(descriptor: unknown, key: string): { id: string; shape: string; space: string; target: string; geometry: { center: number[]; size: number[] } }[] {
  const found: unknown[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      if (record.key === key && Array.isArray(record.collisionProxies)) found.push(...record.collisionProxies);
      else Object.values(record).forEach(visit);
    }
  };
  visit(descriptor);
  const boxes = found.filter((proxy): proxy is { name?: string; center: number[]; size: number[] } => {
    const p = proxy as { center?: unknown; size?: unknown };
    return Array.isArray(p.center) && p.center.length === 3 && Array.isArray(p.size) && p.size.length === 3;
  });
  return boxes.map((box, index) => ({
    id: `box-${index}${box.name ? `-${String(box.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}` : ""}`.replace(/-+$/, ""),
    shape: "box",
    space: "asset-local",
    target: key,
    geometry: { center: box.center, size: box.size },
  }));
}

export type CandidateContext = {
  release: string;
  bundleDir: string;
  descriptor: unknown;
  outDir: string;
  revision: string;
  recipes: { path: string; sha256: string }[];
  processors: { id: string; version: string }[];
};

/** Build and verify one entry's candidate directory; failing checks are recorded as NOT MET waivers, never hidden. */
export async function buildCandidate(item: Extract<PlanItem, { action: "candidate" }>, context: CandidateContext) {
  const { asset, previous } = item.change;
  const dir = path.join(context.outDir, item.id);
  await rm(dir, { recursive: true, force: true });
  await mkdir(path.join(dir, "evidence"), { recursive: true });
  const reader = io();
  const documents: Document[] = [];
  const lods: ProductionCandidateInput["lods"] = [];
  for (const [index, entry] of asset.levels.entries()) {
    const glb = await levelGlb(context.bundleDir, entry);
    await writeFile(path.join(dir, `lod${index}.glb`), glb);
    documents.push(await reader.readBinary(glb));
    lods.push({ path: `lod${index}.glb`, switchDistanceM: index === 0 ? null : (LOD_SWITCH_M[index - 1] ?? LOD_SWITCH_M.at(-1)!) });
  }
  const profile = composeProcessingProfile(item.facets);
  // A piece that hangs from a figure socket declares the nodes it is bound by (#911); otherwise its own socket.* nodes.
  const sockets = item.attachment ? [...item.attachment.nodes].sort() : socketNodes(documents[0]!);
  const evidence: ProductionCandidateInput["evidence"] = {};
  const measured: Measured = {};
  if (profile.evidence.includes("alpha-coverage") && measurableAlphaCoverage(documents)) measured["alpha-coverage"] = await alphaCoverage(documents);
  for (const key of profile.evidence) {
    const { content, summary } = evidenceFor(key, documents, sockets, item.attachment, measured);
    await writeFile(path.join(dir, "evidence", `${key}.json`), stablePrettyJson(content));
    evidence[key] = { path: `evidence/${key}.json`, summary };
  }
  const boxes = profile.collision.spaces.includes("asset-local") ? descriptorBoxes(context.descriptor, asset.key) : [];
  const collision: ProductionCandidateInput["collision"] = boxes.length
    ? { declaration: "proxies", path: null, proxies: boxes }
    : { declaration: "none", reason: `The ${context.release} release declares no ${profile.collision.spaces.join("/")} collision proxies for ${asset.key}; the game keeps collider authority` };
  const waivers: Record<string, string> = {};
  const input = (): ProductionCandidateInput => ({
    logicalAssetId: item.id,
    facets: item.facets,
    config: { automatic: "#906", release: context.release, entry: asset.key, variant: asset.variant, lodSwitchHintsM: LOD_SWITCH_M, waivers },
    producer: { repository: TOOLING_REPO, revision: context.revision, processors: context.processors, receipts: [] },
    recipes: context.recipes,
    sources: asset.levels.map((entry) => ({ role: entry === asset.levels[0] ? "release-entry" : "release-entry-level", sha256: entry.sha256, mediaType: "model/gltf+json" })),
    baseline: previous ? { source: "release", id: `${context.release}:${asset.key}:${asset.variant}`, sha256: previous.levels[0]!.sha256 ?? null } : null,
    lods,
    sockets,
    collision,
    evidence,
    review: {
      instructions: [
        `${item.change.status === "new" ? "New" : "Changed"} entry ${asset.key} (variant ${asset.variant}) of the ${context.release} rolling release, submitted automatically after its publish (#906).`,
        previous ? "Compare it with the previous revision and the source level at game-camera distances." : "Check it at the game camera: silhouette, materials, scale and each level at its switch distance.",
        "Failed checks are what the published bytes do not meet; approval needs them fixed or deliberately waived.",
      ],
      views: lods.map((lod, level) => ({ lod: level, distanceM: lod.switchDistanceM ?? 5 })),
      poses: documents[0]!.getRoot().listAnimations().slice(0, 4).map((animation) => ({ clip: animation.getName(), timeSeconds: 0 })),
    },
  });
  for (let attempt = 0; ; attempt += 1) {
    try {
      await writeProductionCandidate(dir, input());
      break;
    } catch (error) {
      const failed = /technical check '([a-z-]+)' failed: (.+)$/.exec((error as Error).message);
      if (!failed || attempt > profile.checks.length) throw error;
      waivers[failed[1]!] = `${NOT_MET}${failed[2]}`;
    }
  }
  const { manifest, manifestSha256 } = await verifyProductionCandidate(dir, { repositoryRoot: ROOT });
  return { dir, manifest, manifestSha256 };
}

const LFS_POINTER = Buffer.from("version https://git-lfs.github.com/spec/v1");

/** A reference model's bytes; a Git LFS pointer is hydrated first (`git lfs pull --include`), or refused. */
export async function referenceBytes(relative: string, root = ROOT): Promise<Uint8Array> {
  const file = path.join(root, relative);
  const pointer = (bytes: Uint8Array) => Buffer.from(bytes.subarray(0, LFS_POINTER.length)).equals(LFS_POINTER);
  let bytes = new Uint8Array(await readFile(file));
  if (pointer(bytes)) {
    run("git", ["-C", root, "lfs", "pull", "--include", relative]);
    bytes = new Uint8Array(await readFile(file));
  }
  if (pointer(bytes)) throw new Error(`${relative} is still a Git LFS pointer after git lfs pull`);
  return bytes;
}

/**
 * The reference model of a committed candidate (#1622): the one its release profile names for the variant of the
 * release entry it replaces (`baseline` `<release>:<key>:<variant>` from a release), if any.
 */
export function candidateReference(manifest: { baseline?: { id: string; source: string } | null }, profiles: ProfileFile): Reference | null {
  if (manifest.baseline?.source !== "release") return null;
  const [release, , variant] = manifest.baseline.id.split(":");
  const profile = release ? profiles.releases[release] : undefined;
  return (profile && "facets" in profile && variant && profile.reference?.[variant]) || null;
}

/**
 * The studio manifest of a verified candidate directory, and the files to upload by digest. A `reference` model (#1622)
 * joins the artifacts as `reference/<asset>.glb` and is named in `review_config.reference`, unless it is one of the
 * candidate's own files (the body's own candidate); the candidate manifest, its hash and its checks stay as they are.
 */
export async function studioManifest(release: string, dir: string, manifest: Awaited<ReturnType<typeof buildCandidate>>["manifest"], previous: LogicalAsset | null, reference: Reference | null = null) {
  const candidateBytes = new Uint8Array(await readFile(path.join(dir, PRODUCTION_CANDIDATE_FILE)));
  const files = new Map<string, Uint8Array>([[PRODUCTION_CANDIDATE_FILE, candidateBytes]]);
  for (const artifact of manifest.artifacts) files.set(artifact.path, new Uint8Array(await readFile(path.join(dir, artifact.path))));
  const studio: StudioManifest = {
    schema: STUDIO_SCHEMA,
    asset: manifest.logicalAssetId,
    candidate: { name: PRODUCTION_CANDIDATE_FILE, sha256: sha256Bytes(candidateBytes), bytes: candidateBytes.byteLength, media_type: "application/json" },
    artifacts: manifest.artifacts.map((artifact) => ({ name: artifact.path, sha256: artifact.sha256, bytes: artifact.byteLength, media_type: artifact.mediaType })),
    game_revision: GAME_REVISION,
    review_config: {
      cameras: ["orbit"], fov_degrees: 50, switch_distances_m: manifest.lods.slice(1).map((lod) => lod.switchDistanceM),
      // #914: the clip libraries the candidate carries (kept inside the humanoid joint limits) are the ones it plays.
      ...(manifest.clips?.length ? { clip_libraries: manifest.clips } : {}),
    },
    ...(previous ? { baseline: `${release}:${previous.key}:${previous.variant}@release` } : {}),
    technical: studioChecks(manifest as never),
  };
  if (reference) {
    const bytes = await referenceBytes(reference.path);
    const sha256 = sha256Bytes(bytes);
    if (!manifest.artifacts.some((artifact) => artifact.sha256 === sha256)) {
      const name = `${REFERENCE_DIR}/${reference.asset}.glb`;
      files.set(name, bytes);
      studio.artifacts.push({ name, sha256, bytes: bytes.byteLength, media_type: "model/gltf-binary" });
      studio.review_config.reference = { artifact: name, asset: reference.asset, note: `the model this piece is worn on (${reference.path}), drawn as a translucent ghost; not part of the candidate` };
    }
  }
  return { studio, files };
}

// ---------------------------------------------------------------------------------------------------------------
// Running it

function run(command: string, args: string[], options: { allowFailure?: boolean } = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0 && !options.allowFailure) throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return { ok: result.status === 0, stdout: result.stdout };
}

function liveTarName(release: string, repository = TOOLING_REPO): string | undefined {
  const result = run("gh", ["release", "view", release, "--repo", repository, "--json", "assets", "--jq", ".assets[].name"], { allowFailure: true });
  return result.ok ? result.stdout.split("\n").find((name) => name.endsWith(".tar")) : undefined;
}

/** Download the live release's tar and descriptor into `dir`; returns the tar's file name. */
function downloadLive(release: string, dir: string, repository = TOOLING_REPO): string {
  const tar = liveTarName(release, repository);
  if (!tar) throw new Error(`${release}: the live release holds no .tar`);
  run("gh", ["release", "download", release, "--repo", repository, "--pattern", tar, "--pattern", "descriptor.json", "--dir", dir, "--clobber"], { allowFailure: true });
  return tar;
}

/** The bundle manifest in the tar of `release`; undefined when the release does not exist or holds no tar. */
async function releasedManifest(release: string, repository = TOOLING_REPO): Promise<string | undefined> {
  const tar = liveTarName(release, repository);
  if (!tar) return undefined;
  const work = await mkdtemp(path.join(tmpdir(), `manifest-${release}-`));
  try {
    run("gh", ["release", "download", release, "--repo", repository, "--pattern", tar, "--dir", work]);
    return run("tar", ["-xOf", path.join(work, tar), "manifest.json"]).stdout;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function keepPrevious(release: string, file: string): Promise<number> {
  // A release the studio does not review (maps-shortbread's tiles and styles) is no asset bundle and has no
  // manifest.json; its review job submits nothing, so there are no live entries to keep.
  const profile = (await readProfiles()).releases[release];
  if (profile && "unsupported" in profile) {
    await writeFile(file, "{}");
    console.log(`${release}: not reviewed in the studio (${profile.unsupported}); kept no live entries in ${file}`);
    return 0;
  }
  const manifest = await releasedManifest(release);
  await writeFile(file, manifest ?? "{}");
  console.log(`${release}: kept the live bundle manifest${manifest ? "" : " (no live tar)"} in ${file}`);
  return 0;
}

type Outcome = { id: string; status: string; result: string; detail: string };
type SubmissionSummary = { outcomes: Outcome[]; removed: string[] } | { unsupported: string };

function summaryMarkdown(release: string, dryRun: boolean, summary: SubmissionSummary, studioUrl?: string): string {
  const lines = [`### Production Studio: ${release}${dryRun ? " (dry run)" : ""}`, ""];
  if ("unsupported" in summary) {
    lines.push(`Not submitted: ${summary.unsupported}`);
  } else {
    const { outcomes, removed } = summary;
    if (!outcomes.length) lines.push("No new or changed entries.");
    else {
      lines.push("| Asset | Change | Result | Detail |", "| --- | --- | --- | --- |");
      for (const outcome of outcomes) lines.push(`| \`${outcome.id}\` | ${outcome.status} | ${outcome.result} | ${outcome.detail.replaceAll("|", "\\|")} |`);
    }
    if (removed.length) lines.push("", `Removed from the release (their studio tasks stay): ${removed.map((id) => `\`${id}\``).join(", ")}`);
  }
  if (studioUrl) lines.push("", `Inbox: ${studioUrl.replace(/\/+$/, "")}/`);
  return `${lines.join("\n")}\n`;
}

async function writeSummary(file: string | undefined, markdown: string): Promise<void> {
  if (file) await writeFile(file, markdown, { flag: "a" });
  else console.log(markdown);
}

/**
 * Where a verified candidate goes, and sending it: a new task, a revision of the asset's task, or nothing when the
 * task's latest revision holds the same bytes. Without a client, or with `dryRun`, it only says what it would do.
 */
export async function deliver(client: StudioClient | null, studioUrl: string | undefined, dryRun: boolean, id: string, studio: StudioManifest, files: Map<string, Uint8Array>, manifestSha256: string, githubRef?: string) {
  const failed = studio.technical.filter((check) => check.status === "fail").map((check) => check.name);
  const checks = failed.length ? `failed checks: ${failed.join(", ")}` : "all checks pass";
  if (githubRef) studio.github_ref = githubRef;
  let decision: Decision | null = null;
  let open: StudioTask | undefined;
  if (client) {
    const tasks = await client.tasks(id);
    open = tasks.filter((task) => task.asset === id && task.state !== "rejected").sort((a, b) => b.id - a.id)[0];
    decision = studioDecision(tasks, id, open ? await client.latestManifest(open.id) : null, studio);
  }
  // A no-op leaves the task's link as it is unless it differs from the one this submission names.
  const relink = decision?.kind === "unchanged" && githubRef !== undefined && open?.github_ref !== githubRef;
  if (dryRun || !client) {
    const would = decision === null ? "would submit (studio not queried)" : decision.kind === "new-task" ? "would create a task" : decision.kind === "revision" ? `would revise task ${decision.task} (based on r${decision.basedOn})` : `unchanged in task ${decision.task} r${decision.revision}${relink ? `, would link it to ${githubRef}` : ""}`;
    return { result: would, detail: `candidate ${manifestSha256.slice(0, 12)}; ${checks}` };
  }
  if (decision!.kind === "unchanged") {
    let linked = "";
    if (relink) {
      try {
        await client.linkGithub(decision!.task, githubRef!);
        linked = `, linked to ${githubRef}`;
      } catch (error) {
        if (!lacksLinkRoute(error)) throw error;
        linked = ", not linked: the studio has no link route yet";
      }
    }
    return { result: `unchanged (task ${decision!.task} r${decision!.revision})${linked}`, detail: "the latest revision holds these bytes" };
  }
  for (const bytes of files.values()) await client.putBlob(bytes);
  let note = "";
  // A studio that predates `github_ref` refuses the field: send the manifest without it rather than not at all.
  const send = async <T>(call: (manifest: StudioManifest) => Promise<T>): Promise<T> => {
    try {
      return await call(studio);
    } catch (error) {
      if (!studio.github_ref || !refusesGithubRef(error)) throw error;
      const { github_ref: _, ...without } = studio;
      note = "; not linked: the studio does not take github_ref yet";
      return call(without);
    }
  };
  let answer;
  if (decision!.kind === "revision") {
    try {
      answer = await send((manifest) => client.revise(decision!.task, (decision as { basedOn: number }).basedOn, manifest));
    } catch (error) {
      // Another revision landed since the lookup: base this one on the task's newest revision.
      if (!(error instanceof StudioError) || error.status !== 409) throw error;
      const task = (await client.tasks(id)).find((entry) => entry.id === (decision as { task: number }).task)!;
      answer = await send((manifest) => client.revise(task.id, task.revision, manifest));
    }
  } else {
    answer = await send((manifest) => client.submit(manifest));
  }
  const result = answer.duplicate ? `duplicate (task ${answer.task} r${answer.revision})` : decision!.kind === "revision" ? `revision r${answer.revision} of task ${answer.task}` : `new task ${answer.task}`;
  const link = `${studioUrl!.replace(/\/+$/, "")}/#/${client.project}/tasks/${answer.task}/r/${answer.revision}`;
  return { result: `[${result}](${link})`, detail: `${checks}${note}` };
}

function studioClient(dryRun: boolean) {
  const studioUrl = process.env.PRODUCTION_STUDIO_URL || undefined;
  const token = process.env.PRODUCTION_STUDIO_TOKEN || undefined;
  if (!dryRun && (!studioUrl || !token)) throw new Error("PRODUCTION_STUDIO_URL and PRODUCTION_STUDIO_TOKEN must be set to submit (or pass --dry-run)");
  return { studioUrl, client: studioUrl && token ? new StudioClient(studioUrl, token, process.env.PRODUCTION_STUDIO_PROJECT || "mmorpg") : null };
}

/**
 * Submit candidate directories a producer already built and committed (e.g. the Ranger LOD parts, #907): each is
 * verified against its files and recipes, then delivered like a release entry's candidate. Its studio baseline is the
 * manifest's own `baseline`.
 */
export async function submitCandidates(paths: string[], options: CandidatesOptions, studio = studioClient(options.dryRun)) {
  const profiles = await readProfiles();
  const outcomes: Outcome[] = [];
  let failures = 0;
  for (const target of paths) {
    const dir = path.basename(target) === PRODUCTION_CANDIDATE_FILE ? path.dirname(target) : target;
    try {
      const { manifest, manifestSha256 } = await verifyProductionCandidate(dir, { repositoryRoot: ROOT });
      const built = await studioManifest("", dir, manifest, null, candidateReference(manifest, profiles));
      if (manifest.baseline) built.studio.baseline = `${manifest.baseline.id}@${manifest.baseline.source}`;
      const outcome = await deliver(studio.client, studio.studioUrl, options.dryRun, manifest.logicalAssetId, built.studio, built.files, manifestSha256, options.githubRef);
      outcomes.push({ id: manifest.logicalAssetId, status: "candidate", ...outcome });
      console.log(`${manifest.logicalAssetId}: ${outcome.result}; ${outcome.detail}`);
    } catch (error) {
      failures += 1;
      outcomes.push({ id: path.relative(ROOT, dir), status: "candidate", result: "**failed**", detail: (error as Error).message.split("\n")[0]! });
      console.error(`${dir} failed: ${(error as Error).message}`);
    }
  }
  await writeSummary(options.summary, summaryMarkdown("candidates", options.dryRun || !studio.client, { outcomes, removed: [] }, studio.studioUrl));
  return failures ? 1 : 0;
}

type SubmitOptions = { previous?: string; bundle?: string; entries: "changed" | "*" | string[]; work?: string; summary?: string; githubRef?: string; repository?: string; against?: string; dryRun: boolean };

async function submit(release: string, options: SubmitOptions): Promise<number> {
  const profiles = await readProfiles();
  const profile = profiles.releases[release];
  if (profile && "unsupported" in profile) {
    await writeSummary(options.summary, summaryMarkdown(release, options.dryRun, profile));
    return 0;
  }
  const releaseData = new Map(readReleaseData(ROOT));
  const { studioUrl, client } = studioClient(options.dryRun);

  const work = options.work ? path.resolve(options.work) : await mkdtemp(path.join(tmpdir(), `studio-${release}-`));
  await mkdir(work, { recursive: true });
  const bundleSource = options.bundle ? path.resolve(options.bundle) : path.join(work, "release");
  let tar: string;
  if (options.bundle) {
    const names = (await Array.fromAsync(new Bun.Glob("*.tar").scan(bundleSource))).sort();
    if (names.length !== 1) throw new Error(`${bundleSource} must hold exactly one .tar`);
    tar = names[0]!;
  } else {
    await mkdir(bundleSource, { recursive: true });
    tar = downloadLive(release, bundleSource, options.repository);
  }
  const bundleDir = path.join(work, "bundle");
  await rm(bundleDir, { recursive: true, force: true });
  await mkdir(bundleDir, { recursive: true });
  run("tar", ["-xf", path.join(bundleSource, tar), "-C", bundleDir]);
  const current = JSON.parse(await readFile(path.join(bundleDir, "manifest.json"), "utf8")) as BundleManifest;
  const before = options.previous ? await readFile(options.previous, "utf8") : options.against ? await releasedManifest(options.against, options.repository) : "{}";
  // Without them every entry would look new.
  if (before === undefined) throw new Error(`${options.against}: no entries to compare with`);
  const previous = JSON.parse(before) as BundleManifest;
  const descriptor = await readFile(path.join(bundleSource, "descriptor.json"), "utf8").then(JSON.parse).catch(() => null);

  const { changes, removed } = changedAssets(previous, current, options.entries);
  const plan = submissionPlan(release, changes, profiles);
  const script = releaseData.get(release)?.script;
  const recipes = await hashRepositoryFiles(ROOT, [SCRIPT, PROFILES_FILE, ...(script ? [script] : [])]);
  const processors = [{ id: "@gltf-transform/core", version: JSON.parse(await readFile(path.join(ROOT, "node_modules/@gltf-transform/core/package.json"), "utf8")).version }];
  const revision = process.env.GITHUB_SHA ?? run("git", ["-C", ROOT, "rev-parse", "HEAD"]).stdout.trim();
  const context: CandidateContext = { release, bundleDir, descriptor, outDir: path.join(work, "candidates"), revision, recipes, processors };

  const outcomes: Outcome[] = [];
  let failures = 0;
  for (const item of plan) {
    const status = item.change.status;
    if (item.action === "unsupported") {
      outcomes.push({ id: item.id, status, result: "not submitted", detail: item.reason });
      console.log(`${release}: ${item.id} (${status}) not submitted: ${item.reason}`);
      continue;
    }
    try {
      const built = await buildCandidate(item, context);
      const { studio, files } = await studioManifest(release, built.dir, built.manifest, item.change.previous, item.reference ?? null);
      const outcome = await deliver(client, studioUrl, options.dryRun, item.id, studio, files, built.manifestSha256, options.githubRef);
      outcomes.push({ id: item.id, status, ...outcome });
      console.log(`${release}: ${item.id} (${status}): ${outcome.result}; ${outcome.detail}`);
    } catch (error) {
      failures += 1;
      outcomes.push({ id: item.id, status, result: "**failed**", detail: (error as Error).message.split("\n")[0]! });
      console.error(`${release}: ${item.id} (${status}) failed: ${(error as Error).message}`);
    }
  }
  if (!options.work) await rm(work, { recursive: true, force: true });
  await writeSummary(options.summary, summaryMarkdown(release, options.dryRun || !client, { outcomes, removed }, studioUrl));
  return failures ? 1 : 0;
}

export function parseSubmit(args: string[]): SubmitOptions {
  const options: SubmitOptions = { entries: "changed", dryRun: false };
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i]!;
    if (flag === "--dry-run") options.dryRun = true;
    else if (["--previous", "--bundle", "--work", "--summary", "--entries", "--github-ref", "--repository", "--against"].includes(flag) && args[i + 1] !== undefined) {
      const value = args[++i]!;
      if (flag === "--entries") options.entries = value.trim() === "" ? "changed" : value.trim() === "*" ? "*" : value.split(",").map((id) => id.trim()).filter(Boolean);
      else if (flag === "--github-ref") options.githubRef = githubRefArgument(value);
      else options[flag.slice(2) as "previous" | "bundle" | "work" | "summary" | "repository" | "against"] = value;
    } else throw new Error(`unknown argument '${flag}'`);
  }
  return options;
}

/** An empty `--github-ref` (an unset workflow input) names nothing; anything else must be `owner/repository#number`. */
const githubRefArgument = (value: string) => (value.trim() === "" ? undefined : parseGithubRef(value.trim()));

export type CandidatesOptions = { dryRun: boolean; summary?: string; githubRef?: string };

/** `submit-candidates` arguments: candidate paths and `--summary`, `--github-ref`, `--dry-run`. */
export function parseSubmitCandidates(args: string[]): { paths: string[]; options: CandidatesOptions } {
  const options: CandidatesOptions = { dryRun: false }, paths: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--summary" && args[i + 1] !== undefined) options.summary = args[++i]!;
    else if (arg === "--github-ref" && args[i + 1] !== undefined) options.githubRef = githubRefArgument(args[++i]!);
    else if (arg.startsWith("--")) throw new Error(`unknown argument '${arg}'`);
    else paths.push(arg);
  }
  return { paths, options };
}

async function main(args: string[]): Promise<number> {
  const [command, release, ...rest] = args;
  if (command === "previous" && release && rest.length === 1) return keepPrevious(release, rest[0]!);
  if (command === "submit" && release) return submit(release, parseSubmit(rest));
  if (command === "submit-candidates") {
    const { paths, options } = parseSubmitCandidates(args.slice(1));
    if (paths.length) return submitCandidates(paths, options);
  }
  console.error("Usage: bun scripts/production-studio-submit.ts previous <release> <file> | submit <release> [--previous <file>] [--bundle <dir>] [--entries '*'|<id,...>] [--work <dir>] [--summary <file>] [--github-ref <owner/repo#n>] [--repository <owner/repo> [--against <release>-v<N>]] [--dry-run] | submit-candidates <candidate dir or candidate.json>... [--summary <file>] [--github-ref <owner/repo#n>] [--dry-run]");
  return 2;
}

if (import.meta.main) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
