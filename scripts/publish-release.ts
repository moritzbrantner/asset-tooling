// Rebuild and publish rolling releases from CI (#397, README "Publishing a rolling release"). The
// `Publish rolling releases` workflow runs it on every push to main and on a manual dispatch per release:
//   bun scripts/publish-release.ts plan --changed <file> [--base <commit>] [--explain]
//   bun scripts/publish-release.ts plan --release <name>    # one release (workflow_dispatch)
//   bun scripts/publish-release.ts build <release> <out>    # run the release's maintained build into <out>
//   bun scripts/publish-release.ts budget <release> <out>   # the publish budget check alone, for pull requests (#732)
//   bun scripts/publish-release.ts publish <release> <out> [--dry-run]
// `publish` uploads every top-level file of <out> the rolling release does not already hold byte for byte, in paced, retried
// batches checked back by sha256 (#982), then removes live files the build no longer produces (Atlas Decision 7.1.5).
// It verifies the tar against its export.ref.json first, skips the upload when the live release already holds the
// same tar, and refuses when a consumer in consumers.json pins the release exactly and neither its default branch nor
// its open `agent/repin-<release>` branch (scripts/prepare-release.ts) pins the new build. A release a consumer follows
// by Renovate also gets each new build as an immutable `<release>-v<N>` release, keeping a few (Atlas Decision 7.1.8).
import path from "node:path";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { findConsumers, loadConsumers, pinnedSha256, readArtifacts, type Artifacts, type Consumer, type Pin } from "./prepare-release.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "./report-kit-costs.ts";
import { verifyMapsShortbreadRelease } from "./build-maps-shortbread-release.ts";
import { readReleaseData, RELEASES_DIR } from "./release-data.ts";
import { sourceClosure, touches, type SourceReference } from "./source-closure.ts";
import { useSharedGenerationCache } from "./generation-cache.ts";

export { touches };

const ROOT = path.resolve(import.meta.dir, "..");
const TOOLING_REPO = process.env.GITHUB_REPOSITORY ?? "moritzbrantner/asset-tooling";

export type RollingRelease = {
  name: string;
  /** The build script under scripts/, run as `bun <script> --out <out> ...args`. */
  script: string;
  args?: string[];
  /** Needs Blender (adapters/blender/release.json) for external.blender.script@1. */
  blender?: boolean;
  /** Needs the hydrated Git LFS payloads under assets/canonical/. */
  lfs?: boolean;
  /**
   * Needs this stability/processors.json processor: the workflow checks out its pinned repository and commit with
   * its cargo dependencies and names the checkout in ASSET_TOOLING_PROCESSOR_CHECKOUT_3DLAB.
   */
  processor?: string;
  /** Needs KTX-Software's `ktx` CLI for KTX2 downloads. */
  ktx?: boolean;
  /** The publish job's timeout, when the build needs more than DEFAULT_TIMEOUT_MINUTES. */
  timeoutMinutes?: number;
  /** The Temurin JDK (actions/setup-java `java-version`) the build needs, if any. */
  java?: string;
};

export const DEFAULT_TIMEOUT_MINUTES = 60;

/**
 * Every rolling release CI rebuilds: one releases/<name>.json each (scripts/release-data.ts), so adding a release
 * edits no shared file. A manual dispatch accepts exactly these names.
 */
export const ROLLING_RELEASES: RollingRelease[] = readReleaseData(ROOT).map(([name, { note: _note, budget: _budget, ...release }]) => ({ name, ...release }));

/** Rolling releases CI cannot rebuild yet, and why. They are still published by hand. */
export const MANUAL_RELEASES: Record<string, string> = {
  "greyhaven-starter": "its release adds KTX2 per-entry downloads and hand-framed composition renders that no single build script produces",
  "farm-crops": "no maintained build script packs its wheat.tar and corn.tar release layout (examples/wheat and examples/corn stop at the package)",
};

/** Files every build depends on besides its own import graph. The publishing scripts and consumers.json change no build output. */
export const SHARED_SOURCES = ["package.json", "bun.lock", "scripts/pack-asset-bundle.ts"];

export function rollingRelease(name: string): RollingRelease {
  const release = ROLLING_RELEASES.find((entry) => entry.name === name);
  if (release) return release;
  if (MANUAL_RELEASES[name]) throw new Error(`${name} is not built in CI: ${MANUAL_RELEASES[name]}`);
  throw new Error(`unknown rolling release '${name}'`);
}

/** The Geometry Nodes library: a core and one module per family. Joined, so a closure with this file doesn't include it. */
const NODE_LIBRARY = path.posix.join("adapters", "blender", "geometry_nodes");

/**
 * The library's families a release's groups come from. A run loads the core and its group's family only, so the other
 * families change nothing in the build. The Infinigen object generators (src/world-sources.ts) count as the family
 * "infinigen": a run loads their module and pinned environment only for one of their groups (#1275). A release that
 * reads the library without an entry here counts all of it.
 */
export const RELEASE_NODE_FAMILIES: Record<string, readonly string[]> = {};
const INFINIGEN_FAMILY = "infinigen";
/** The Infinigen module and the two files it reads. Joined for the same reason as NODE_LIBRARY. */
const INFINIGEN_SOURCES = ["src/infinigen-mesh.ts", ...["infinigen_mesh.py", "infinigen-requirements.txt"].map((file) => path.posix.join("adapters", "blender", file))];

type DeclaredSourceRule = "shared-source" | "release-manifest" | "build-script" | "build-argument" | "blender-pin" | "lfs-input" | "processor-pin";

/**
 * The repository paths a release's build reads: the build script's transitive local imports, every repo path
 * literal they name (Blender recipes, catalog manifests, descriptors), its own releases/<name>.json and the repository
 * paths its `args` pass to the script (an icon set's directory, docs/icon-kits.md), Blender's pin when it needs Blender,
 * the canonical payloads when it needs LFS, and the shared packing/publishing files.
 * Over-matching only costs a rebuild that `publish` then skips as unchanged.
 */
export function releaseSources(release: RollingRelease, root = ROOT, trace?: Map<string, SourceReference | { rule: DeclaredSourceRule }>): string[] {
  const declared = new Map<string, DeclaredSourceRule>(SHARED_SOURCES.map(source => [source, "shared-source"]));
  declared.set(`${RELEASES_DIR}/${release.name}.json`, "release-manifest");
  declared.set(release.script, "build-script");
  for (const argument of release.args ?? []) {
    if (argument.includes("/") && existsSync(path.join(root, argument))) declared.set(argument, "build-argument");
  }
  if (release.blender) {
    declared.set("adapters/blender/release.json", "blender-pin");
  }
  if (release.lfs) {
    declared.set("assets/canonical", "lfs-input");
  }
  if (release.processor) {
    declared.set("stability/processors.json", "processor-pin");
  }
  const references = trace && new Map<string, SourceReference>();
  const families = RELEASE_NODE_FAMILIES[release.name];
  const unused = families && !families.includes(INFINIGEN_FAMILY) ? INFINIGEN_SOURCES : [];
  const closure = sourceClosure([release.script], root, undefined, references && { references }).filter((source) => !unused.includes(source));
  const modules = families && ["core", ...families.filter((name) => name !== INFINIGEN_FAMILY)].map((name) => `${NODE_LIBRARY}/${name}.py`);
  const transitive = modules ? closure.flatMap((source) => source === NODE_LIBRARY ? modules : [source]) : closure;
  if (modules && references?.has(NODE_LIBRARY)) {
    for (const module of modules) references.set(module, references.get(NODE_LIBRARY)!);
    references.delete(NODE_LIBRARY);
  }
  if (trace && references) {
    for (const [source, reference] of references) {
      trace.set(source, reference);
    }
    for (const [source, rule] of declared) {
      trace.set(source, { rule });
    }
  }
  return [...new Set([...declared.keys(), ...transitive])].sort();
}

/** One publish job: the release and what its runner needs (an empty `processor` means none). */
export type PlanEntry = { release: string; blender: boolean; lfs: boolean; processor: string; ktx: boolean; timeout: number; java?: string };

type DependencyPath = "package.json" | "bun.lock";
type DependencyScope = "shared" | "release";
type DependencyFallback = "missing-baseline" | "invalid-baseline" | "unreadable-baseline" | "unclassified-dependency-diff" | "unreadable-import-graph";
type PlanReason =
  | { rule: "unknown-change-set" | "manual-release" }
  | ({ path: string; source: string } & (SourceReference | { rule: DeclaredSourceRule | "release-source" }))
  | { rule: "dependency-import"; path: DependencyPath; chain: string[]; scope: DependencyScope; from: string }
  | { rule: "unresolved-dependency-import"; path: DependencyPath; scope: DependencyScope; from: string }
  | { rule: "dependency-fallback"; path: DependencyPath; reason: DependencyFallback };
type ExplainedPlanEntry = PlanEntry & { reasons: PlanReason[] };

function isDependencyPath(file: string): file is DependencyPath {
  return file === "package.json" || file === "bun.lock";
}

export function planEntry(release: RollingRelease): PlanEntry {
  return {
    release: release.name, blender: !!release.blender, lfs: !!release.lfs, processor: release.processor ?? "", ktx: !!release.ktx,
    timeout: release.timeoutMinutes ?? DEFAULT_TIMEOUT_MINUTES,
    ...(release.java ? { java: release.java } : {}),
  };
}

// Bun executes the release scripts directly; tsc and declaration packages are only
// used for typechecking. Other devDependencies can participate in asset generation.
// Nested lock entries for runtime packages (e.g. @types/three/meshoptimizer) are
// deliberately NOT exempted, even when they are dependencies of a type package.
const TYPECHECK_ONLY = /^(?:@types\/[^/]+|bun-types|undici-types|typescript|@typescript\/typescript-[a-z0-9-]+)$/;
type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("expected object");
  return value as JsonObject;
}

function withoutTypecheckPackages(value: unknown): JsonObject {
  return Object.fromEntries(Object.entries(object(value)).filter(([name]) => !TYPECHECK_ONLY.test(name)));
}

function withoutTypecheckDevDependencies(value: unknown): JsonObject {
  const { devDependencies, ...rest } = object(value);
  return { ...rest, devDependencies: withoutTypecheckPackages(devDependencies ?? {}) };
}

function releaseManifest(text: string): JsonObject {
  // Nothing here imports itself by name: what `exports` entries name counts as changed files instead (exportedFiles).
  const { exports: _exports, ...manifest } = object(JSON.parse(text));
  if ("scripts" in manifest) {
    // The repository's typecheck task is only called by validation.
    const { typecheck: _typecheck, ...scripts } = object(manifest.scripts);
    return { ...manifest, scripts };
  }
  return manifest;
}

/**
 * The files that the added, changed and removed `exports` entries of package.json name, and whether anything else of
 * the manifest changed. Undefined for a manifest or an entry of another shape.
 */
export function exportedFiles(beforeManifest: string, afterManifest: string): { files: string[]; only: boolean } | undefined {
  try {
    const { exports: old, ...before } = object(JSON.parse(beforeManifest)), { exports: now, ...after } = object(JSON.parse(afterManifest));
    const [previous, next] = [object(old ?? {}), object(now ?? {})], files = new Set<string>();
    for (const name of new Set([...Object.keys(previous), ...Object.keys(next)])) {
      if (Bun.deepEquals(previous[name], next[name], true)) {
        continue;
      }
      for (const file of [previous[name], next[name]]) {
        if (file !== undefined) {
          if (typeof file !== "string") throw new Error("unsupported exports entry");
          files.add(path.posix.normalize(file));
        }
      }
    }
    return { files: [...files].sort(), only: Bun.deepEquals(before, after, true) };
  } catch {
    return undefined;
  }
}

function releaseDependencyState(manifestText: string, lockText: string): unknown {
  const manifest = withoutTypecheckDevDependencies(releaseManifest(manifestText));
  const { packages, workspaces, ...rest } = object(Bun.JSONC.parse(lockText));
  // This optimization is only proved for the existing single-workspace text lock.
  const workspace = object(workspaces);
  if (rest.lockfileVersion !== 2 || Object.keys(workspace).length !== 1 || !("" in workspace)) throw new Error("unsupported lockfile");
  return { manifest, lock: { ...rest, workspaces: { "": withoutTypecheckDevDependencies(workspace[""]) }, packages: withoutTypecheckPackages(packages) } };
}

/** Unknown formats, resolution changes outside the type-only set, and non-development
 * manifest edits keep the conservative rebuild behavior. Validation still typechecks. */
export function typecheckOnlyDependencyChange(beforeManifest: string, beforeLock: string, afterManifest: string, afterLock: string): boolean {
  try {
    return Bun.deepEquals(releaseDependencyState(beforeManifest, beforeLock), releaseDependencyState(afterManifest, afterLock), true);
  } catch {
    return false;
  }
}

// Compare every resolution (including nested copies) by package family. Following
// reverse dependency edges in both snapshots deliberately over-matches ambiguous
// peer/optional resolutions instead of guessing Bun's physical hoisting layout.
const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"] as const;

function splitDependencies(value: unknown): { rest: JsonObject; groups: Record<string, JsonObject> } {
  const rest = { ...object(value) };
  const groups: Record<string, JsonObject> = {};
  for (const key of DEPENDENCY_FIELDS) {
    groups[key] = object(rest[key] ?? {});
    delete rest[key];
  }
  return { rest, groups };
}

function packageFamily(entry: unknown): string {
  if (!Array.isArray(entry) || typeof entry[0] !== "string") throw new Error("unsupported lock entry");
  const name = /^(@[\w.-]+\/[\w.-]+|[\w.-]+)@\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.exec(entry[0])?.[1];
  if (!name) throw new Error("unsupported package identity");
  return name;
}

/** Each impacted family keeps a dependency chain back to each changed input. */
function dependencyImpact(beforeManifest: string, beforeLock: string, afterManifest: string, afterLock: string): Map<string, Map<DependencyPath, string[]>> | undefined {
  try {
    const changed = new Map<string, Map<DependencyPath, string[]>>();
    const pending: { family: string; file: DependencyPath; chain: string[] }[] = [];
    const mark = (family: string, file: DependencyPath, chain = [family]) => {
      const causes = changed.get(family) ?? new Map<DependencyPath, string[]>();
      if (!causes.has(file)) {
        causes.set(file, chain);
        changed.set(family, causes);
        pending.push({ family, file, chain });
      }
    };
    const parents = new Map<string, Set<string>>();
    const parse = (manifestText: string, lockText: string) => {
      const manifest = splitDependencies(releaseManifest(manifestText));
      const { packages, workspaces, ...rest } = object(Bun.JSONC.parse(lockText));
      const workspace = object(workspaces);
      if (rest.lockfileVersion !== 2 || Object.keys(workspace).length !== 1 || !("" in workspace)) throw new Error("unsupported lockfile");
      return { manifest, workspace: splitDependencies(workspace[""]), header: rest, packages: object(packages) };
    };
    const before = parse(beforeManifest, beforeLock), after = parse(afterManifest, afterLock);
    const same = (a: unknown, b: unknown) => Bun.deepEquals(a, b, true);
    if (!same(before.header, after.header) || !same(before.manifest.rest, after.manifest.rest) || !same(before.workspace.rest, after.workspace.rest)) return undefined;
    const compareGroups = (a: Record<string, JsonObject>, b: Record<string, JsonObject>, file: DependencyPath) => {
      for (const key of DEPENDENCY_FIELDS) {
        const old = a[key]!, next = b[key]!;
        for (const name of new Set([...Object.keys(old), ...Object.keys(next)])) {
          if (!same(old[name], next[name])) {
            mark(name, file);
          }
        }
      }
    };
    compareGroups(before.manifest.groups, after.manifest.groups, "package.json");
    compareGroups(before.workspace.groups, after.workspace.groups, "bun.lock");
    for (const key of new Set([...Object.keys(before.packages), ...Object.keys(after.packages)])) {
      const old = before.packages[key], next = after.packages[key];
      if (!same(old, next)) {
        if (old !== undefined) {
          mark(packageFamily(old), "bun.lock");
        }
        if (next !== undefined) {
          mark(packageFamily(next), "bun.lock");
        }
      }
    }
    for (const snapshot of [before, after]) {
      for (const [key, entry] of Object.entries(snapshot.packages)) {
        const parent = packageFamily(entry);
        if (key !== parent && !key.endsWith("/" + parent)) throw new Error("ambiguous package alias");
        const { groups } = splitDependencies((entry as unknown[])[2] ?? {});
        for (const group of Object.values(groups)) {
          for (const name of Object.keys(group)) {
            const set = parents.get(name) ?? new Set<string>();
            set.add(parent);
            parents.set(name, set);
          }
        }
      }
    }
    for (const { family, file, chain } of pending) {
      for (const parent of parents.get(family) ?? []) {
        mark(parent, file, [...chain, parent]);
      }
    }
    return changed;
  } catch {
    return undefined;
  }
}

/** Undefined means that a safe scope could not be established; rebuild conservatively. */
export function changedDependencyFamilies(beforeManifest: string, beforeLock: string, afterManifest: string, afterLock: string): Set<string> | undefined {
  const impact = dependencyImpact(beforeManifest, beforeLock, afterManifest, afterLock);
  return impact && new Set(impact.keys());
}

function dependencyFallback(changed: string[], root: string, reason: DependencyFallback): ExplainedPlanEntry[] {
  const reasons = changed.filter(isDependencyPath).map((file): PlanReason => ({ rule: "dependency-fallback", path: file, reason }));
  return selectPlan(changed.filter(file => !isDependencyPath(file)), root, () => reasons);
}

/** Use the same closure for ordinary builds, shared checks and external package usage. */
function selectDependencyChanges(changed: string[], beforeManifest: string, beforeLock: string, afterManifest: string, afterLock: string, root: string): ExplainedPlanEntry[] {
  const exported = exportedFiles(beforeManifest, afterManifest);
  if (!exported) {
    return dependencyFallback(changed, root, "unclassified-dependency-diff");
  }
  changed = [...changed, ...exported.files];
  const withoutDependencies = changed.filter(file => !isDependencyPath(file));
  if (typecheckOnlyDependencyChange(beforeManifest, beforeLock, afterManifest, afterLock)) {
    return selectPlan(withoutDependencies, root);
  }
  const impact = dependencyImpact(beforeManifest, beforeLock, afterManifest, afterLock);
  if (!impact) {
    return dependencyFallback(changed, root, "unclassified-dependency-diff");
  }
  if (impact.size === 0) {
    return selectPlan(withoutDependencies, root);
  }
  const dependencyPaths = new Set([...impact.values()].flatMap(causes => [...causes.keys()]));
  const dependencyReasons = (packages: Map<string, string>, scope: DependencyScope): PlanReason[] => {
    const reasons: PlanReason[] = [];
    for (const [family, causes] of impact) {
      const from = packages.get(family);
      if (from) {
        for (const [file, chain] of causes) {
          reasons.push({ rule: "dependency-import", path: file, chain, scope, from });
        }
      }
    }
    const unresolved = packages.get("*");
    if (unresolved) {
      for (const file of dependencyPaths) {
        reasons.push({ rule: "unresolved-dependency-import", path: file, scope, from: unresolved });
      }
    }
    return reasons;
  };
  const selections = new Map<string, PlanReason[]>();
  try {
    const shared = new Map([["playwright", ".github/workflows/publish-releases.yml"], ["@playwright/test", "scripts/check-game-loaders.ts"]]);
    sourceClosure(["scripts/pack-asset-bundle.ts", "scripts/report-kit-costs.ts", "scripts/prepare-release.ts", "scripts/check-game-loaders.ts", "scripts/game-loaders/web-check.ts"], root, undefined, { packages: shared });
    const sharedReasons = dependencyReasons(shared, "shared");
    for (const release of ROLLING_RELEASES) {
      const entries = [release.script];
      if (release.name === "maps-shortbread") {
        entries.push("examples/maps-shortbread/build.ts");
      }
      const packages = new Map<string, string>();
      sourceClosure(entries, root, undefined, { packages });
      selections.set(release.name, [...sharedReasons, ...dependencyReasons(packages, "release")]);
    }
  } catch {
    return dependencyFallback(changed, root, "unreadable-import-graph");
  }
  return selectPlan(withoutDependencies, root, release => selections.get(release.name) ?? []);
}

async function releasePlanAtBase(changed: string[] | "all", base?: string): Promise<ExplainedPlanEntry[]> {
  if (changed === "all" || !changed.some(isDependencyPath)) {
    return selectPlan(changed, ROOT);
  }
  if (!base) {
    return dependencyFallback(changed, ROOT, "missing-baseline");
  }
  if (!/^[0-9a-f]{40}$/i.test(base)) {
    return dependencyFallback(changed, ROOT, "invalid-baseline");
  }
  const previous = (file: string) => spawnSync("git", ["show", base + ":" + file], { cwd: ROOT, encoding: "utf8", timeout: 30_000, maxBuffer: 64 * 1024 * 1024 });
  let manifest: string;
  let lock: string;
  const beforeManifest = previous("package.json"), beforeLock = previous("bun.lock");
  if (beforeManifest.status !== 0 || beforeLock.status !== 0) {
    return dependencyFallback(changed, ROOT, "unreadable-baseline");
  }
  try {
    [manifest, lock] = await Promise.all([
      readFile(path.join(ROOT, "package.json"), "utf8"), readFile(path.join(ROOT, "bun.lock"), "utf8"),
    ]);
  } catch {
    return dependencyFallback(changed, ROOT, "unclassified-dependency-diff");
  }
  return planDependencyChanges(changed, beforeManifest.stdout, beforeLock.stdout, manifest, lock, ROOT, true);
}

/** The releases whose sources `changed` touches, or all of them when the change set is unknown. */
function selectPlan(changed: string[] | "all", root: string, extraReasons = (_release: RollingRelease): PlanReason[] => []): ExplainedPlanEntry[] {
  if (changed === "all") {
    return ROLLING_RELEASES.map(release => ({ ...planEntry(release), reasons: [{ rule: "unknown-change-set" }] }));
  }
  const paths = [...new Set(changed)].sort();
  return ROLLING_RELEASES.flatMap(release => {
    const reasons = [...extraReasons(release)];
    if (paths.length) {
      const references = new Map<string, SourceReference | { rule: DeclaredSourceRule }>();
      let sources: string[];
      try {
        sources = releaseSources(release, root, references);
      } catch (error) {
        if (reasons.some(reason => reason.rule === "dependency-fallback")) {
          return [{ ...planEntry(release), reasons }];
        }
        throw error;
      }
      for (const file of paths) {
        for (const source of sources) {
          if (touches([source], file)) {
            const reference = references.get(source) ?? { rule: "release-source" as const };
            reasons.push({ ...reference, path: file, source });
          }
        }
      }
    }
    return reasons.length ? [{ ...planEntry(release), reasons }] : [];
  });
}

function planOutput(entries: ExplainedPlanEntry[], explain: boolean): PlanEntry[] {
  return explain ? entries : entries.map(({ reasons: _reasons, ...entry }) => entry);
}

export function planDependencyChanges(changed: string[], beforeManifest: string, beforeLock: string, afterManifest: string, afterLock: string, root: string, explain: true): ExplainedPlanEntry[];
export function planDependencyChanges(changed: string[], beforeManifest: string, beforeLock: string, afterManifest: string, afterLock: string, root?: string): PlanEntry[];
export function planDependencyChanges(changed: string[], beforeManifest: string, beforeLock: string, afterManifest: string, afterLock: string, root = ROOT, explain = false): PlanEntry[] {
  return planOutput(selectDependencyChanges(changed, beforeManifest, beforeLock, afterManifest, afterLock, root), explain);
}

export function plan(changed: string[] | "all", root = ROOT): PlanEntry[] {
  return planOutput(selectPlan(changed, root), false);
}

/** Every top-level regular file of the build output, with export.ref.json last so a reader keyed on it sees the new tar. */
export async function releaseFiles(dir: string): Promise<string[]> {
  const names = (await readdir(dir, { withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => entry.name).sort();
  return [...names.filter((name) => name !== "export.ref.json"), ...names.filter((name) => name === "export.ref.json")];
}

function sameJson(a: string, b: string): boolean {
  try {
    return Bun.deepEquals(JSON.parse(a), JSON.parse(b), true);
  } catch {
    return a === b;
  }
}

/** Whether one pinned file already pins these artifacts. JSON copies compare by value, since a consumer may reformat them. */
export async function pinMatches(content: string, pin: Pin, artifacts: Artifacts): Promise<boolean> {
  if (pin.type === "tar-sha256" || pin.type === "manifest-sha256") {
    const at = content.indexOf(pin.after);
    if (at < 0) return false;
    const hash = /(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/.exec(content.slice(at + pin.after.length));
    return hash?.[0] === (await pinnedSha256(pin, artifacts));
  }
  const from = pin.type === "export-ref" ? "export.ref.json" : pin.from;
  if (!artifacts.releaseFiles.includes(from)) throw new Error(`${pin.path}: the build has no ${from}`);
  return sameJson(content, await readFile(path.join(artifacts.dir, from), "utf8"));
}

export type FetchFile = (repo: string, file: string, ref?: string) => string | undefined;

/** The pinned consumers that would fail to load these artifacts, checking each one's default and re-pin branches. */
export async function blockingConsumers(consumers: Consumer[], release: string, artifacts: Artifacts, fetchFile: FetchFile): Promise<string[]> {
  const blocking: string[] = [];
  for (const consumer of findConsumers(consumers, release).pinned) {
    let ready: string | undefined;
    for (const ref of [undefined, `agent/repin-${release}`]) {
      const results = await Promise.all(consumer.pins!.map(async (pin) => {
        const content = fetchFile(consumer.repo, pin.path, ref);
        return content !== undefined && await pinMatches(content, pin, artifacts);
      }));
      if (results.every(Boolean)) { ready = ref ?? "default branch"; break; }
    }
    if (ready) console.log(`${consumer.repo}: pins the new build on its ${ready}`);
    else blocking.push(consumer.repo);
  }
  return blocking;
}

/**
 * How many immutable `<release>-v<N>` versions a Renovate-followed release keeps, besides any a consumer still pins
 * (Atlas Decision 7.1.8: a few recent revisions, never the one a consumer loads).
 */
export const KEPT_VERSIONS = 5;

/** N of an immutable `<release>-v<N>` tag, or undefined for the rolling tag and every other release's tags. */
export function versionOf(release: string, tag: string): number | undefined {
  const match = /^(.+)-v(\d+)$/.exec(tag);
  return match?.[1] === release ? Number(match[2]) : undefined;
}

/** The immutable version of `release` a consumer's pin file downloads, read from its release download URL. */
export function pinnedVersion(release: string, content: string): string | undefined {
  for (const match of content.matchAll(/\/releases\/download\/([^/"\s]+)\//g)) {
    if (versionOf(release, match[1]!) !== undefined) return match[1];
  }
  return undefined;
}

/** The versions retention deletes, oldest first: every one but the newest `keep` and those a consumer still pins. */
export function staleVersions(release: string, tags: string[], pinned: string[], keep = KEPT_VERSIONS): string[] {
  const newestFirst = tags.filter((tag) => versionOf(release, tag) !== undefined).sort((a, b) => versionOf(release, b)! - versionOf(release, a)!);
  return newestFirst.slice(keep).filter((tag) => !pinned.includes(tag)).reverse();
}

/** How the notes of a version this workflow made begin. */
const VERSION_NOTES = "Immutable build ";

/**
 * Whether retention may delete a version with these notes. The numbered releases made by hand before the workflow made
 * versions (humanoid-ranger-male-v1 to -v9) stay while consumers need them (Atlas Decision 7.1.5): the settings
 * playground downloads one and is not in consumers.json.
 */
export const madeByWorkflow = (notes: string) => notes.startsWith(VERSION_NOTES);

/** The checksums of every other file of a version, as `sha256sum` writes them, for consumers that pin files instead of the tar. */
export const FILE_LIST = "SHA256SUMS";
/** The list's own checksum, where Renovate finds the one a pin must move to, as in `<archive>.tar.sha256`. */
export const FILE_LIST_SHA256 = `${FILE_LIST}.sha256`;

/** The FILE_LIST of a version that holds `assets` (name to `sha256:` digest), sorted by name. One changed file changes its checksum. */
export function fileList(assets: Map<string, string | undefined>): string {
  return [...assets].filter(([name]) => name !== FILE_LIST && name !== FILE_LIST_SHA256).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, digest]) => {
    const sha256 = /^sha256:([0-9a-f]{64})$/.exec(digest ?? "")?.[1];
    if (!sha256) throw new Error(`GitHub reports no sha256 for ${name}`);
    return `${sha256}  ${name}\n`;
  }).join("");
}

function run(command: string, args: string[], options: { allowFailure?: boolean } = {}): { ok: boolean; stdout: string; stderr: string } {
  const result = spawnSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const ok = result.status === 0;
  const stderr = result.stderr || result.error?.message || "";
  if (!ok && !options.allowFailure) throw new Error(`${command} ${args.join(" ")} failed: ${stderr || result.stdout}`);
  return { ok, stdout: result.stdout, stderr };
}

/**
 * Release uploads go out in small, paced batches (#982): one `gh release upload` of 457 files ran into GitHub's
 * secondary rate limit half way, after `--clobber` had already deleted the live copies of files it had not re-sent,
 * which left the rolling release without files its consumers load.
 */
export const UPLOAD_BATCH = 10;
const UPLOAD_PAUSE_MS = 3_000;
/** Waits before each retry of a failed batch: GitHub asks for "a few minutes" after a secondary rate limit. */
export const UPLOAD_BACKOFF_MS = [60_000, 120_000, 240_000, 480_000, 600_000] as const;

/** `files` in upload order, cut into batches of `size`. */
export function uploadBatches<T>(files: readonly T[], size = UPLOAD_BATCH): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < files.length; i += size) batches.push(files.slice(i, i + size));
  return batches;
}

/** Whether a failed `gh` call is worth retrying: rate limits, server errors and dropped connections. */
export function retryableGhError(stderr: string): boolean {
  return /secondary rate limit|rate limit exceeded|HTTP (403|429|5\d\d)|timed? ?out|ECONNRESET|connection reset|unexpected EOF|TLS handshake/i.test(stderr);
}

/** One `gh` call, retried with UPLOAD_BACKOFF_MS on a retryable error; any other error, or the last one, throws with GitHub's message. */
function runWithRetry(args: string[], what: string): void {
  for (let attempt = 0; ; attempt += 1) {
    const result = run("gh", args, { allowFailure: true });
    if (result.ok) return;
    const wait = UPLOAD_BACKOFF_MS[attempt];
    if (wait === undefined || !retryableGhError(result.stderr)) throw new Error(`${what} failed after ${attempt + 1} attempt(s): ${result.stderr.trim() || result.stdout.trim()}`);
    console.log(`${what}: ${result.stderr.trim().split("\n")[0]}; retrying in ${wait / 1000} s`);
    Bun.sleepSync(wait);
  }
}

/** The live release's assets, by name, with their `sha256:` digests. */
function liveAssets(name: string): Map<string, string | undefined> {
  const assets = JSON.parse(run("gh", ["release", "view", name, "--repo", TOOLING_REPO, "--json", "assets"]).stdout).assets as { name: string; digest?: string }[];
  return new Map(assets.map((asset) => [asset.name, asset.digest]));
}

/** The files the release does not hold with exactly these bytes. */
export function missingOrDifferent(live: Map<string, string | undefined>, built: Map<string, string>): string[] {
  return [...built].filter(([file, sha256]) => live.get(file) !== `sha256:${sha256}`).map(([file]) => file);
}

/**
 * Uploads `files` from `dir` to release `name` in paced batches (each retried on rate limits), then reads the release
 * back and checks every file is there with these bytes. A file missing or different afterwards gets one more upload
 * round; if any is still wrong, it fails with their names, so a release is never reported published without them.
 */
async function uploadAssets(name: string, dir: string, files: string[]): Promise<void> {
  const built = new Map(await Promise.all(files.map(async (file) => [file, await sha256File(path.join(dir, file))] as [string, string])));
  let pending = files;
  for (let round = 0; round < 2 && pending.length; round += 1) {
    const batches = uploadBatches(pending);
    batches.forEach((batch, index) => {
      runWithRetry(["release", "upload", name, "--repo", TOOLING_REPO, "--clobber", ...batch.map((file) => path.join(dir, file))],
        `${name}: upload batch ${index + 1}/${batches.length} (${batch.length} file(s))`);
      if (index < batches.length - 1) Bun.sleepSync(UPLOAD_PAUSE_MS);
    });
    pending = missingOrDifferent(liveAssets(name), new Map(pending.map((file) => [file, built.get(file)!])));
    if (pending.length) console.log(`${name}: ${pending.length} file(s) missing or different after round ${round + 1}: ${pending.join(", ")}`);
  }
  if (pending.length) throw new Error(`${name}: the release still lacks ${pending.length} uploaded file(s): ${pending.join(", ")}`);
  console.log(`${name}: verified ${files.length} uploaded file(s) by name and sha256`);
}

const ghFetchFile: FetchFile = (repo, file, ref) => {
  const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
  const result = run("gh", ["api", "-H", "Accept: application/vnd.github.raw", `repos/${repo}/contents/${file}${query}`], { allowFailure: true });
  return result.ok ? result.stdout : undefined;
};

/** The tar sha256 the live release holds, or undefined when it has none. */
function liveTarSha256(release: string, tar: string): string | undefined {
  const result = run("gh", ["release", "download", release, "--repo", TOOLING_REPO, "--pattern", `${tar}.sha256`, "--output", "-"], { allowFailure: true });
  return result.ok ? /^([0-9a-f]{64}) {2}/.exec(result.stdout)?.[1] : undefined;
}

/** The live release files this build did not produce: entries and renders an earlier build left behind. */
export function staleReleaseFiles(live: string[], built: string[]): string[] {
  const current = new Set(built);
  return live.filter((name) => !current.has(name)).sort();
}

/**
 * Provenance files. Beside an unchanged tar, a copy that differs only in values records that a different source
 * revision built the same bytes (a whole recipe file's hash changed by an edit to builders this release never calls,
 * #874), so the live copy, whose sources also built these bytes, stays. A copy with other fields or entries records
 * something the live one lacks (the zoo-animals variants, #1312) and is published, as is one the release does not have.
 */
export const PROVENANCE_FILES: ReadonlySet<string> = new Set(["lineage.json"]);

/** Whether two JSON values have the same fields and array lengths throughout, whatever their leaf values. */
export function sameJsonStructure(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameJsonStructure(item, b[index]));
  }
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    return (a === null || typeof a !== "object") && (b === null || typeof b !== "object");
  }
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && sameJsonStructure(left[key], right[key]));
}

/**
 * The built files whose bytes the live release lacks, by GitHub's per-asset sha256 digest. The tar can stay identical
 * while files derived from it change, such as the KTX2 download textures or the compacted clips (#683), so an unchanged
 * tar alone does not mean nothing changed. A PROVENANCE_FILES entry counts only when the live release has none or it
 * is in `restructured`, the ones whose fields or entries differ from the live copy's.
 */
export function changedReleaseFiles(live: Map<string, string | undefined>, built: Map<string, string>, restructured: ReadonlySet<string> = new Set()): string[] {
  return [...built]
    .filter(([name, sha256]) => PROVENANCE_FILES.has(name) ? !live.has(name) || restructured.has(name) : live.get(name) !== `sha256:${sha256}`)
    .map(([name]) => name).sort();
}

async function sha256File(file: string): Promise<string> {
  return new Bun.CryptoHasher("sha256").update(await Bun.file(file).arrayBuffer()).digest("hex");
}

/** The `changedReleaseFiles` of the build in `dir` against the published release `tag`. */
async function changedAgainst(tag: string, dir: string, files: string[]): Promise<string[]> {
  const live = liveAssets(tag);
  const built = new Map(await Promise.all(files.map(async (file) => [file, await sha256File(path.join(dir, file))] as [string, string])));
  const restructured = new Set<string>();
  for (const file of files) {
    if (!PROVENANCE_FILES.has(file) || !live.has(file) || live.get(file) === `sha256:${built.get(file)}`) continue;
    const published = run("gh", ["release", "download", tag, "--repo", TOOLING_REPO, "--pattern", file, "--output", "-"]).stdout;
    if (!sameJsonStructure(JSON.parse(published), JSON.parse(await readFile(path.join(dir, file), "utf8")))) restructured.add(file);
  }
  return changedReleaseFiles(live, built, restructured);
}

/** Uploads the built files the live release holds different bytes for, when its tar already matches. */
async function publishChangedFiles(name: string, dir: string, files: string[], tarSha256: string, dryRun: boolean): Promise<boolean> {
  const changed = await changedAgainst(name, dir, files);
  if (!changed.length) return false;
  if (dryRun) {
    console.log(`${name}: would replace ${changed.length} changed file(s) beside the unchanged tar: ${changed.join(", ")}`);
    return true;
  }
  await uploadAssets(name, dir, changed);
  console.log(`${name}: published tar ${tarSha256} (unchanged) with ${changed.length} changed file(s): ${changed.join(", ")}`);
  return true;
}

/** Removes what `staleReleaseFiles` names. It runs once the current build is live, so a reader always finds a complete set. */
function pruneRelease(name: string, built: string[], dryRun: boolean): void {
  const live = run("gh", ["release", "view", name, "--repo", TOOLING_REPO, "--json", "assets", "--jq", ".assets[].name"]).stdout.split("\n").filter(Boolean);
  const stale = staleReleaseFiles(live, built);
  if (!stale.length) return;
  console.log(`${name}: ${dryRun ? "would remove" : "removing"} ${stale.length} file(s) this build did not produce: ${stale.join(", ")}`);
  if (dryRun) return;
  for (const file of stale) runWithRetry(["release", "delete-asset", name, file, "--repo", TOOLING_REPO, "--yes"], `${name}: delete ${file}`);
}

/**
 * Adds FILE_LIST and then FILE_LIST_SHA256 to version `tag`, once every other file is there: until then Renovate finds
 * no checksum for a list, so no pin can move to a version that is still being filled. It describes what the version
 * holds, not what was built, and never replaces a finished list. Versions from before the lists get theirs too.
 */
export async function addFileList(tag: string, assets: typeof liveAssets = liveAssets, upload: typeof uploadAssets = uploadAssets): Promise<void> {
  const live = assets(tag);
  if (live.has(FILE_LIST_SHA256)) return;
  const dir = await mkdtemp(path.join(tmpdir(), `${tag}-files-`));
  try {
    await writeFile(path.join(dir, FILE_LIST), fileList(live));
    await writeFile(path.join(dir, FILE_LIST_SHA256), `${await sha256File(path.join(dir, FILE_LIST))}  ${FILE_LIST}\n`);
    await upload(tag, dir, [FILE_LIST]);
    await upload(tag, dir, [FILE_LIST_SHA256]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Gives the build its own immutable `<release>-v<N>` release for the consumers Renovate keeps on one version, unless
 * the newest version already holds it (`changedReleaseFiles`: a consumer reads the files beside the tar from its version
 * too, #1312), then deletes the versions retention no longer keeps. A consumer's pinned version is never deleted; when
 * a pin file cannot be read, nothing is.
 */
async function publishVersion(name: string, dir: string, files: string[], artifacts: Artifacts, renovate: Consumer[], dryRun: boolean): Promise<void> {
  if (!renovate.length) return;
  const tags = run("gh", ["release", "list", "--repo", TOOLING_REPO, "--limit", "1000", "--json", "tagName", "--jq", ".[].tagName"]).stdout.split("\n").filter(Boolean);
  const latest = Math.max(0, ...tags.map((tag) => versionOf(name, tag) ?? 0));
  if (latest && !(await changedAgainst(`${name}-v${latest}`, dir, files)).length) {
    console.log(`${name}: ${name}-v${latest} already holds this build of tar ${artifacts.sha256}`);
    // A run that stopped between the last file and the list left a full version without one.
    if (!dryRun) await addFileList(`${name}-v${latest}`);
  } else {
    const tag = `${name}-v${latest + 1}`;
    if (dryRun) {
      console.log(`${name}: would create ${tag} with ${files.join(", ")}`);
    } else {
      const notes = `${VERSION_NOTES}${latest + 1} of the rolling \`${name}\` release (tar sha256 \`${artifacts.sha256}\`). Renovate moves consumer pins here; retention keeps the newest ${KEPT_VERSIONS} and every pinned version.`;
      const target = process.env.GITHUB_SHA ? ["--target", process.env.GITHUB_SHA] : [];
      // Created empty, then filled in paced batches (#982): one create with every file ran into the same rate limit.
      runWithRetry(["release", "create", tag, "--repo", TOOLING_REPO, "--latest=false", "--title", tag, "--notes", notes, ...target], `${name}: create ${tag}`);
      await uploadAssets(tag, dir, files);
      await addFileList(tag);
      console.log(`${name}: created ${tag}`);
      tags.push(tag);
    }
  }
  const pins = renovate.map((consumer) => ghFetchFile(consumer.repo, consumer.pinFile!));
  if (pins.some((content) => content === undefined)) {
    console.log(`${name}: could not read every Renovate consumer's pin file; keeping all versions`);
    return;
  }
  const pinned = pins.map((content) => pinnedVersion(name, content!)).filter((tag): tag is string => tag !== undefined);
  for (const tag of staleVersions(name, tags, pinned)) {
    if (!madeByWorkflow(JSON.parse(run("gh", ["release", "view", tag, "--repo", TOOLING_REPO, "--json", "body"]).stdout).body)) {
      console.log(`${name}: keeping ${tag}, which was made by hand`);
      continue;
    }
    console.log(`${name}: ${dryRun ? "would delete" : "deleting"} ${tag}, past the newest ${KEPT_VERSIONS} and pinned by no consumer`);
    if (!dryRun) runWithRetry(["release", "delete", tag, "--repo", TOOLING_REPO, "--cleanup-tag", "--yes"], `${name}: delete ${tag}`);
  }
}

/** Every way the built `tar` exceeds KIT_BUDGETS[name], empty when it fits or the release has no budget. */
export async function tarBudgetViolations(name: string, tar: string): Promise<string[]> {
  const budget = KIT_BUDGETS[name];
  if (!budget) return [];
  const unpacked = await mkdtemp(path.join(tmpdir(), `${name}-cost-`));
  try {
    run("tar", ["-xf", tar, "-C", unpacked]);
    return kitBudgetViolations(await kitCost(unpacked), budget);
  } finally {
    await rm(unpacked, { recursive: true, force: true });
  }
}

/** The publish job's budget check on its own, for pull requests (#732): exits 1 where publish would refuse the tar. */
async function checkBudget(name: string, out: string): Promise<number> {
  rollingRelease(name);
  const artifacts = await readArtifacts(path.resolve(out));
  const violations = await tarBudgetViolations(name, path.join(artifacts.dir, artifacts.tar));
  if (violations.length) {
    console.error(`${name}: publish would refuse tar ${artifacts.sha256}: over its KIT_BUDGETS limit: ${violations.join("; ")}.`);
    return 1;
  }
  console.log(`${name}: tar ${artifacts.sha256} is within ${KIT_BUDGETS[name] ? "its KIT_BUDGETS limit" : "budget (none declared)"}`);
  return 0;
}

async function publish(name: string, out: string, dryRun: boolean): Promise<number> {
  rollingRelease(name);
  const dir = path.resolve(out);
  const artifacts = await readArtifacts(dir);
  if (name === "maps-shortbread") {
    console.log(JSON.stringify(await verifyMapsShortbreadRelease(dir)));
  } else {
    console.log(run("bun", [path.join(ROOT, "scripts/pack-asset-bundle.ts"), "--verify", path.join(dir, artifacts.tar), "--ref", path.join(dir, "export.ref.json")]).stdout.trim());
  }
  const files = await releaseFiles(dir);
  const consumers = await loadConsumers();
  const { renovate, unpinned } = findConsumers(consumers, name);
  const live = liveTarSha256(name, artifacts.tar);
  if (live === artifacts.sha256) {
    if (!(await publishChangedFiles(name, dir, files, artifacts.sha256, dryRun))) console.log(`${name}: the live release already holds tar ${artifacts.sha256}; nothing to publish`);
    pruneRelease(name, files, dryRun);
    await publishVersion(name, dir, files, artifacts, renovate, dryRun);
    return 0;
  }
  const violations = await tarBudgetViolations(name, path.join(dir, artifacts.tar));
  if (violations.length) {
    console.error(`${name}: refusing to publish tar ${artifacts.sha256}: over its KIT_BUDGETS limit: ${violations.join("; ")}.`);
    return 1;
  }
  for (const consumer of unpinned) console.log(`${consumer.repo}: not pinned (${consumer.note ?? "reads the live release"})`);
  for (const consumer of renovate) console.log(`${consumer.repo}: Renovate moves ${consumer.pinFile} to the new version`);
  const blocking = await blockingConsumers(consumers, name, { ...artifacts, releaseFiles: files }, ghFetchFile);
  if (blocking.length) {
    console.error(
      `${name}: refusing to publish tar ${artifacts.sha256}: ${blocking.join(", ")} pin${blocking.length === 1 ? "s" : ""} the live release and would fail to load it.\n` +
        `Download this run's '${name}' artifact, run 'bun scripts/prepare-release.ts ${name} <artifact dir>' to open the re-pin PRs, then re-run this job.`,
    );
    return 1;
  }
  if (dryRun) {
    console.log(`${name}: would replace ${files.join(", ")} (live tar ${live ?? "none"})`);
    await publishVersion(name, dir, files, artifacts, renovate, true);
    return 0;
  }
  if (!run("gh", ["release", "view", name, "--repo", TOOLING_REPO], { allowFailure: true }).ok) {
    run("gh", ["release", "create", name, "--repo", TOOLING_REPO, "--title", `${name} (rolling)`, "--notes", `Rolling release of \`${name}\` (Atlas Decision 7.1.5), replaced in place by the Publish rolling releases workflow.`]);
  }
  // Only what the live release does not already hold byte for byte; export.ref.json last, once the rest is live.
  const liveFiles = liveAssets(name);
  const built = new Map(await Promise.all(files.map(async (file) => [file, await sha256File(path.join(dir, file))] as [string, string])));
  const changed = missingOrDifferent(liveFiles, built);
  await uploadAssets(name, dir, changed.filter((file) => file !== "export.ref.json"));
  if (changed.includes("export.ref.json")) await uploadAssets(name, dir, ["export.ref.json"]);
  console.log(`${name}: published tar ${artifacts.sha256} (was ${live ?? "none"}): ${changed.length} of ${files.length} file(s) changed: ${changed.join(", ")}`);
  pruneRelease(name, files, false);
  await publishVersion(name, dir, files, artifacts, renovate, false);
  return 0;
}

async function main(args: string[]): Promise<number> {
  const [command, ...rest] = args;
  if (command === "plan") {
    const flags = rest.filter(arg => arg !== "--explain");
    const explain = rest.length === flags.length + 1;
    if (rest.length === flags.length || explain) {
      const [mode, input, baseFlag, base] = flags;
      if (mode === "--release" && input && flags.length === 2) {
        const entry = planEntry(rollingRelease(input));
        console.log(JSON.stringify(planOutput([{ ...entry, reasons: [{ rule: "manual-release" }] }], explain)));
        return 0;
      }
      if (mode === "--changed" && input && (flags.length === 2 || (flags.length === 4 && baseFlag === "--base" && base))) {
        const text = await readFile(input, "utf8");
        const changed = text.trim() === "*" ? "all" : text.split("\n").map((line) => line.trim()).filter(Boolean);
        console.log(JSON.stringify(planOutput(await releasePlanAtBase(changed, base), explain)));
        return 0;
      }
    }
  }
  if (command === "build" && rest.length === 2) {
    const release = rollingRelease(rest[0]!);
    // #516: every build reuses one generation cache (ASSET_TOOLING_GENERATION_CACHE_DIR, by default
    // .asset-tooling/cache), which the workflow restores and saves between runs of a Blender release.
    console.error(`generation cache: ${useSharedGenerationCache()}`);
    const result = spawnSync("bun", [path.join(ROOT, release.script), "--out", path.resolve(rest[1]!), ...(release.args ?? [])], { stdio: "inherit" });
    return result.status ?? 1;
  }
  if (command === "budget" && rest.length === 2) return checkBudget(rest[0]!, rest[1]!);
  if (command === "publish" && (rest.length === 2 || (rest.length === 3 && rest[2] === "--dry-run"))) {
    return publish(rest[0]!, rest[1]!, rest[2] === "--dry-run");
  }
  console.error("Usage: bun scripts/publish-release.ts plan --changed <file> [--base <commit>] [--explain] | plan --release <name> [--explain] | build <release> <out> | budget <release> <out> | publish <release> <out> [--dry-run]");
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
