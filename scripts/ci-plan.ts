// Which Validate jobs a change set can affect (scripts/ci-impact.sh, .github/workflows/validate.yml). A pull request
// or a push to main runs a job only when a changed path lies in the source closure (scripts/source-closure.ts) of what
// that job executes. Change sets that cannot be listed completely, the nightly schedule and a manual dispatch run
// everything. Per-kit data stays out of shared code (#574): each Blender suite's test/blender/<suite>/suite.json and
// each rolling release's releases/<name>.json, so adding a kit selects only that kit's tests:
//   bun scripts/ci-plan.ts [--branch] --all
//   bun scripts/ci-plan.ts [--branch] --changed <file with one path per line>
// It prints GitHub step outputs; --branch marks a run outside a pull request.
//
// Each Blender job also gets `inputs`, a digest of the content it reads (withInputs). validate.yml hands it to the
// passed-before action, which skips a job whose exact inputs already passed: the run after a merge, or a second
// push that left those files alone. The change set picks the jobs; the digest only lets a picked job skip.
import path from "node:path";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { sourceClosure, touches } from "./source-closure.ts";
import { plan as releasePlan, SHARED_SOURCES, type PlanEntry } from "./publish-release.ts";

const ROOT = path.resolve(import.meta.dir, "..");

/** A change to validation itself runs every job, so the edit proves each job still works. */
const VALIDATION = [".github/workflows/validate.yml", "scripts/ci-impact.sh", "scripts/ci-plan.ts", "scripts/source-closure.ts"];
/** Runtime and toolchain files every Bun job depends on. */
const RUNTIME = ["package.json", "bun.lock", "bunfig.toml", "tsconfig.json", "mise.toml", "scripts/install-ffmpeg.ts"];
/** Files every Blender run depends on besides its own recipe. */
const BLENDER_RUNTIME = ["adapters/blender/release.json", "adapters/blender/script_runner.py", "scripts/install-blender.ts"];
// A suite path ends in "/": `bun test` treats a bare path as a substring filter, so `test/blender/village` would also
// run test/blender/village-garden without hydrating its LFS payloads (#1118).
const BLENDER_DIR = "test/blender";
/**
 * What a suite's tests run of the outside tools scripts/fetch-world-sources.ts pins (docs/oracle-parity.md): Modular
 * Tree's wheel alone, every pinned file, or those and the Infinigen environment (2.3 GB). Without them the tests skip.
 */
export const WORLD_SOURCES = ["mtree", "all", "infinigen"] as const;
export type WorldSources = (typeof WORLD_SOURCES)[number];
/**
 * `ktx`: the suite's builds encode KTX2 textures, so its job installs KTX-Software. `worldSources`: its job fetches
 * these outside tools.
 */
export type BlenderSuite = { suite: string; lfs: string; timeout?: number; ktx?: boolean; worldSources?: WorldSources };

/** Each suite's own data file: `test/blender/<suite>/suite.json`, so adding a suite edits no shared file (#574). */
const SUITE_FILE = "suite.json";
const SUITE_KEYS = new Set(["note", "lfs", "timeout", "ktx", "worldSources"]);

/**
 * The Blender test suites, one CI job each: every directory under test/blender, with the canonical payloads its
 * suite.json hydrates (`lfs`), its job timeout in minutes, whether it needs KTX-Software and which outside tools.
 */
export function blenderSuites(root = ROOT): BlenderSuite[] {
  return readdirSync(path.join(root, BLENDER_DIR), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((suite) => {
      const file = `${BLENDER_DIR}/${suite}/${SUITE_FILE}`;
      const data = JSON.parse(readFileSync(path.join(root, file), "utf8")) as { lfs?: unknown; timeout?: number; ktx?: boolean; worldSources?: WorldSources };
      const unknown = Object.keys(data).filter((key) => !SUITE_KEYS.has(key));
      if (unknown.length) throw new Error(`${file}: unknown keys ${unknown.join(", ")}`);
      if (!Array.isArray(data.lfs) || !data.lfs.every((glob) => typeof glob === "string" && glob)) throw new Error(`${file}: lfs must list path globs`);
      if (data.worldSources !== undefined && !WORLD_SOURCES.includes(data.worldSources)) throw new Error(`${file}: worldSources must be one of ${WORLD_SOURCES.join(", ")}`);
      return {
        suite, lfs: data.lfs.join(","),
        ...(data.timeout === undefined ? {} : { timeout: data.timeout }),
        ...(data.ktx === undefined ? {} : { ktx: data.ktx }),
        ...(data.worldSources === undefined ? {} : { worldSources: data.worldSources }),
      };
    });
}

export const BLENDER_SUITES: BlenderSuite[] = blenderSuites();

/** Paths that run on every platform: the package's own code and tests, not the Linux-only build tooling. */
const CROSS_PLATFORM = /^(src\/(?!browser\/)|test\/(?!blender\/|browser\/|hydrated\/)|examples\/copy\/)/;
/** The Pages gallery's own sources, which the Pages build validates instead. */
const PAGES_ONLY = /^(src\/browser\/|test\/browser\/|src\/(animation-viewer-eligibility|animation-viewer-page|browser-pages-site|catalog-pages-site|catalog-pages|catalog-preview-hints|generated-gallery-assets|ranger-comparison|young-residents-page)\.ts$|test\/(animation-viewer-eligibility|catalog-pages-site|catalog-pages|generated-gallery-assets|ranger-comparison|young-residents-page)\.test\.ts$|scripts\/(build-catalog-pages|build-generated-previews|serve-pages)\.ts$|\.github\/workflows\/pages\.yml$)/;
const PAGES = /^(catalog\/|src\/|licenses\/|THIRD_PARTY_NOTICES\.md$|scripts\/|review\/|adapters\/blender\/|examples\/reconcile-file\.ts$|package\.json$|\.github\/workflows\/(pages|validate)\.yml$)/;
const DOCUMENTATION = /^docs\/|(^|\/)[^/]+\.md$/;

/** `worldSources` is empty for a suite that needs none, so the workflow's step condition reads it as false. */
export type BlenderJob = {
  suite: string; lfs: string; timeout: number; ktx: boolean; worldSources: WorldSources | ""; tests: string;
  /** A digest of the content the job reads (withInputs); the same digest means the same files, tests and setup. */
  inputs?: string;
};

const job = ({ suite, lfs, timeout, ktx, worldSources }: BlenderSuite, tests: string): BlenderJob =>
  ({ suite, lfs, timeout: timeout ?? 15, ktx: !!ktx, worldSources: worldSources ?? "", tests });

export type CiPlan = {
  os: string[];
  blender: BlenderJob[];
  "selected-bundle-consumer": boolean;
  /**
   * The rolling releases whose own sources a pull request changed (#691), built and loaded through the game's
   * loaders before merge. A change to the files every release shares (SHARED_SOURCES: the lockfile, the packer)
   * would rebuild all of them, so it is left to the same check in the publish job, which still runs before upload.
   */
  releases: PlanEntry[];
  "canonical-storage": boolean;
  "processing-contract": boolean;
  stability: boolean;
  pages: boolean;
};

const ALL_OS = ["ubuntu-latest", "macos-latest", "windows-latest"];

function files(dir: string, suffix: string, root: string): string[] {
  return readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(suffix))
    .map((name) => `${dir}/${name.split(path.sep).join("/")}`)
    .sort();
}

const matches = (sources: string[], changed: string[]) => changed.some((file) => touches(sources, file));

function lfsMatches(lfs: string, changed: string[]): boolean {
  const globs = lfs.split(",").map((pattern) => new Bun.Glob(pattern));
  return changed.some((file) => globs.some((glob) => glob.match(file)));
}

/**
 * The scripts a Blender job's setup steps call besides its tests' closures. The workflow itself is in VALIDATION. Keep
 * this short: main moves several times an hour, and a file here that another merge touches makes every Blender job
 * run again after the next merge (a whole directory of release files did exactly that on the first trial).
 */
const BLENDER_JOB = ["scripts/fetch-world-sources.ts", "scripts/install-mtree.ts", "src/mtree.ts"];

/** Every tracked file with git's mode and blob id: its content, and for an LFS payload its pointer, without reading it. */
export function trackedBlobs(root = ROOT): Map<string, string> {
  const listed = spawnSync("git", ["ls-files", "-s", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });
  if (listed.status !== 0) throw new Error(`git ls-files failed in ${root}: ${listed.stderr || listed.error?.message}`);
  const blobs = new Map<string, string>();
  for (const entry of listed.stdout.split("\0")) {
    const tab = entry.indexOf("\t");
    if (tab < 0) continue;
    const [mode, blob] = entry.slice(0, tab).split(" ");
    blobs.set(entry.slice(tab + 1), `${mode} ${blob}`);
  }
  if (blobs.size === 0) throw new Error(`git lists no tracked files in ${root}`);
  return blobs;
}

/** `touches` against a set: true when `file` is one of `sources` or lies under one of them. */
function covers(sources: Set<string>, file: string): boolean {
  for (let end = file.length; end > 0; end = file.lastIndexOf("/", end - 1)) {
    if (sources.has(file.slice(0, end))) return true;
  }
  return false;
}

/** Each suite's tests, the source closure of every test, and all of those closures' paths together. */
export type BlenderSources = { suites: { suite: BlenderSuite; tests: string[] }[]; closures: Map<string, string[]>; reached: Set<string> };

/** Read once per run: the plan picks tests from these closures and the inputs digests hash what they name. */
export function blenderSources(root = ROOT): BlenderSources {
  const suites = blenderSuites(root).map((suite) => ({ suite, tests: files(`${BLENDER_DIR}/${suite.suite}`, ".test.ts", root) }));
  const closures = new Map(suites.flatMap(({ tests }) => tests).map((test) => [test, sourceClosure([test], root)]));
  return { suites, closures, reached: new Set([...closures.values()].flat()) };
}

/**
 * The tracked files a job's digest covers, in git's order: every file that could pick the job. Those are the files
 * blenderPlan looks at (the validation, runtime and Blender runtime files, the closures of the job's tests, its
 * suite.json and canonical payloads, the Blender adapters no closure reaches) and BLENDER_JOB. A release's data
 * file is in when its build script is, as in the plan.
 */
export function inputFiles(job: BlenderJob, root = ROOT, blobs = trackedBlobs(root), sources = blenderSources(root)): string[] {
  const tests = job.tests.endsWith("/") ? sources.suites.find(({ suite }) => suite.suite === job.suite)?.tests : job.tests.split(" ");
  if (!tests?.length) throw new Error(`no tests for the Blender suite ${job.suite}`);
  const named = new Set([...VALIDATION, ...RUNTIME, ...BLENDER_RUNTIME, ...BLENDER_JOB, `${BLENDER_DIR}/${job.suite}/${SUITE_FILE}`]);
  for (const test of tests) {
    const closure = sources.closures.get(test);
    if (!closure) throw new Error(`${test} is not a test of a Blender suite`);
    for (const source of closure) named.add(source);
  }
  const payloads = job.lfs ? job.lfs.split(",").map((pattern) => new Bun.Glob(pattern)) : [];
  const picks = (file: string) =>
    covers(named, file) || payloads.some((glob) => glob.match(file)) ||
    (file.startsWith("adapters/blender/") && !covers(sources.reached, file));
  return [...blobs.keys()].filter((file) => withReleaseScripts([file], root).some(picks));
}

/**
 * Each job with `inputs`: a digest over the job's own settings and the blob of each of its inputFiles. Tools the job
 * downloads without a pin in the repository (FFmpeg, Bun) are not in it; the action's retention limit and the
 * nightly run, which never skips, cover those.
 */
export function withInputs(jobs: BlenderJob[], root = ROOT, blobs = trackedBlobs(root), sources = blenderSources(root)): BlenderJob[] {
  return jobs.map((job) => {
    const hasher = new Bun.CryptoHasher("sha256");
    hasher.update(JSON.stringify([job.suite, job.tests, job.lfs, job.ktx, job.worldSources]));
    for (const file of inputFiles(job, root, blobs, sources)) hasher.update(`\0${file}\0${blobs.get(file)}`);
    return { ...job, inputs: hasher.digest("hex") };
  });
}

/**
 * A release's data file (releases/<name>.json, scripts/release-data.ts) is configuration of its build script, so it
 * counts as a change to that script: the tests that build the release run, no others. A file the tree no longer
 * holds, or cannot be read, counts as a change to the loader instead, which every test reading release data reaches.
 */
function withReleaseScripts(changed: string[], root: string): string[] {
  const scripts = changed.flatMap((file) => {
    if (!/^releases\/[^/]+\.json$/.test(file)) return [];
    try {
      const { script } = JSON.parse(readFileSync(path.join(root, file), "utf8")) as { script?: unknown };
      if (typeof script === "string") return [script];
    } catch {}
    return ["scripts/release-data.ts"];
  });
  return [...new Set([...changed, ...scripts])];
}

/** A change set that cannot be listed, or one that edits validation itself, runs every job. */
const unknown = (changed: string[] | "all"): changed is "all" => changed === "all" || changed.length === 0 || matches(VALIDATION, changed);

/**
 * The Blender jobs `changed` picks. A Blender test runs when its own closure changed (a directory it names covers the
 * files in it). A Blender adapter no test's closure reaches is loaded some other way, so it runs every suite rather
 * than none. A suite's own suite.json or canonical payloads run that whole suite.
 */
export function blenderPlan(changed: string[] | "all", root = ROOT, sources?: BlenderSources): BlenderJob[] {
  if (unknown(changed)) return blenderSuites(root).map((suite) => job(suite, `${BLENDER_DIR}/${suite.suite}/`));
  const code = withReleaseScripts(changed, root).filter((file) => !DOCUMENTATION.test(file));
  const { suites, closures, reached } = sources ?? blenderSources(root);
  const allBlender = matches(RUNTIME, code) || matches(BLENDER_RUNTIME, code) ||
    code.some((file) => file.startsWith("adapters/blender/") && !covers(reached, file));
  return suites.flatMap(({ suite, tests }) => {
    const whole = allBlender || lfsMatches(suite.lfs, code) || code.includes(`${BLENDER_DIR}/${suite.suite}/${SUITE_FILE}`);
    const selected = whole ? tests : tests.filter((test) => matches(closures.get(test)!, code));
    if (selected.length === 0) return [];
    const all = selected.length === tests.length;
    return [job(suite, all ? `${BLENDER_DIR}/${suite.suite}/` : selected.join(" "))];
  });
}

function everything(root: string): CiPlan {
  return {
    os: ALL_OS,
    blender: blenderPlan("all", root),
    "selected-bundle-consumer": true,
    // Every release would be every Blender build; the publish job checks what a merge changes.
    releases: [],
    "canonical-storage": true,
    "processing-contract": true,
    stability: true,
    pages: true,
  };
}

/** The jobs `changed` can affect, or every job when the change set is unknown. */
export function ciPlan(changed: string[] | "all", root = ROOT, sources?: BlenderSources): CiPlan {
  if (unknown(changed)) return everything(root);
  // The Pages build reads no release data, so Pages follows the listed paths only.
  const listed = changed;
  const blender = blenderPlan(listed, root, sources);
  changed = withReleaseScripts(changed, root);
  const code = changed.filter((file) => !DOCUMENTATION.test(file));
  const contract = code.filter((file) => !PAGES_ONLY.test(file));
  const runtime = matches(RUNTIME, code);

  const hydrated = files("test/hydrated", ".ts", root);
  const python = files("scripts", ".py", root);
  return {
    os: contract.some((file) => CROSS_PLATFORM.test(file)) || runtime ? ALL_OS : ["ubuntu-latest"],
    blender,
    "selected-bundle-consumer": runtime || matches(sourceClosure(["scripts/verify-bundle-consumer.ts"], root), code),
    releases: releasePlan(listed.filter((file) => !DOCUMENTATION.test(file) && !SHARED_SOURCES.includes(file)), root),
    "canonical-storage": runtime || matches(["assets/canonical", "catalog", ".gitattributes", ...sourceClosure(["scripts/verify-catalog-storage.ts", ...hydrated], root)], code),
    "processing-contract": matches(["requirements-validation.txt", "examples", "schemas", "stability", ...python], code),
    stability: runtime || matches([
      "stability", ".github/workflows/stability.yml",
      ...sourceClosure(["src/entry.ts", "scripts/check-stability.ts", "scripts/check-processor-contract.ts", "scripts/check-scene-processor-contract.ts", "scripts/check-workflow-bridge.ts"], root),
    ], contract.filter((file) => !file.startsWith("test/"))),
    pages: listed.some((file) => PAGES.test(file)),
  };
}

/**
 * GitHub step outputs: the matrices as JSON, each scoped job as true/false, and the jobs merge-ready may skip. A
 * branch run (a push, the nightly schedule or a manual dispatch) never runs the pull-request-only Stability and Pages
 * validation jobs.
 */
export function stepOutputs(planned: CiPlan, { branch = false } = {}): string {
  // A push to main builds and checks its releases in the publish job instead.
  const plan = branch ? { ...planned, stability: false, pages: false, releases: [] } : planned;
  const jobs = {
    "selected-bundle-consumer": plan["selected-bundle-consumer"],
    "release-consumer": plan.releases.length > 0,
    "blender-script": plan.blender.length > 0,
    "canonical-storage": plan["canonical-storage"],
    "processing-contract": plan["processing-contract"],
    "stability-validation": plan.stability,
    "pages-validation": plan.pages,
  };
  const skipped = Object.entries(jobs).filter(([, run]) => !run).map(([job]) => job);
  return [
    `os=${JSON.stringify(plan.os)}`,
    `blender=${JSON.stringify({ include: plan.blender })}`,
    `blender-enabled=${jobs["blender-script"]}`,
    `selected-bundle-consumer=${plan["selected-bundle-consumer"]}`,
    `releases=${JSON.stringify(plan.releases)}`,
    `canonical-storage=${plan["canonical-storage"]}`,
    `processing-contract=${plan["processing-contract"]}`,
    `stability=${plan.stability}`,
    `pages=${plan.pages}`,
    `allow-skipped=${JSON.stringify(skipped)}`,
  ].join("\n") + "\n";
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const branch = args[0] === "--branch";
  if (branch) args.shift();
  let changed: string[] | "all";
  if (args.length === 1 && args[0] === "--all") changed = "all";
  else if (args.length === 2 && args[0] === "--changed") {
    changed = (await Bun.file(args[1]!).text()).split("\n").map((line) => line.trim()).filter(Boolean);
  } else throw new Error("usage: bun scripts/ci-plan.ts [--branch] --all | --changed <file>");
  const sources = blenderSources();
  const planned = ciPlan(changed, ROOT, sources);
  process.stdout.write(stepOutputs({ ...planned, blender: withInputs(planned.blender, ROOT, trackedBlobs(), sources) }, { branch }));
}
