// Which Validate jobs a change set can affect (scripts/ci-impact.sh, .github/workflows/validate.yml). A pull request
// or a push to main runs a job only when a changed path lies in the source closure (scripts/source-closure.ts) of what
// that job executes. Change sets that cannot be listed completely, the nightly schedule and a manual dispatch run
// everything. Per-kit data stays out of shared code (#574): each Blender suite's test/blender/<suite>/suite.json and
// each rolling release's releases/<name>.json, so adding a kit selects only that kit's tests:
//   bun scripts/ci-plan.ts [--branch] --all
//   bun scripts/ci-plan.ts [--branch] [--catalog-before <root>] --changed <file with one path per line>
// It prints GitHub step outputs; --branch marks a run outside a pull request.
//
// Each Blender job also gets `inputs`, a digest of the content it reads (withInputs). validate.yml hands it to the
// passed-before action, which skips a job whose exact inputs already passed: the run after a merge, or a second
// push that left those files alone. The change set picks the jobs; the digest only lets a picked job skip.
import path from "node:path";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { sourceClosure, touches } from "./source-closure.ts";
import { exportedFiles, plan as releasePlan, releaseSources, rollingRelease, SHARED_SOURCES, type PlanEntry } from "./publish-release.ts";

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
 * these outside tools. `split`: one job per test file and not one for the suite, for a suite whose files are slow
 * and independent, so the slowest file sets the time and not their sum (#1315).
 */
export type BlenderSuite = { suite: string; lfs: string; timeout?: number; ktx?: boolean; worldSources?: WorldSources; split?: boolean };

/** Each suite's own data file: `test/blender/<suite>/suite.json`, so adding a suite edits no shared file (#574). */
const SUITE_FILE = "suite.json";
const SUITE_KEYS = new Set(["note", "lfs", "timeout", "ktx", "worldSources", "split"]);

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
      const data = JSON.parse(readFileSync(path.join(root, file), "utf8")) as { lfs?: unknown; timeout?: number; ktx?: boolean; worldSources?: WorldSources; split?: unknown };
      const unknown = Object.keys(data).filter((key) => !SUITE_KEYS.has(key));
      if (unknown.length) throw new Error(`${file}: unknown keys ${unknown.join(", ")}`);
      if (!Array.isArray(data.lfs) || !data.lfs.every((glob) => typeof glob === "string" && glob)) throw new Error(`${file}: lfs must list path globs`);
      if (data.worldSources !== undefined && !WORLD_SOURCES.includes(data.worldSources)) throw new Error(`${file}: worldSources must be one of ${WORLD_SOURCES.join(", ")}`);
      if (data.split !== undefined && typeof data.split !== "boolean") throw new Error(`${file}: split must be true or false`);
      return {
        suite, lfs: data.lfs.join(","),
        ...(data.timeout === undefined ? {} : { timeout: data.timeout }),
        ...(data.ktx === undefined ? {} : { ktx: data.ktx }),
        ...(data.worldSources === undefined ? {} : { worldSources: data.worldSources }),
        ...(data.split ? { split: true } : {}),
      };
    });
}

export const BLENDER_SUITES: BlenderSuite[] = blenderSuites();

/** Paths that run on every platform: the package's own code and tests, not the Linux-only build tooling. */
const CROSS_PLATFORM = /^(src\/(?!browser\/)|test\/(?!blender\/|browser\/|hydrated\/)|examples\/copy\/)/;
/** The Pages gallery's own sources, which the Pages build validates instead. */
const PAGES_ONLY = /^(src\/browser\/|test\/browser\/|src\/(animation-viewer-eligibility|animation-viewer-page|catalog-pages-site|catalog-pages|catalog-preview-hints|generated-gallery-assets|ranger-comparison|young-residents-page)\.ts$|test\/(animation-viewer-eligibility|catalog-pages-site|catalog-pages|generated-gallery-assets|ranger-comparison|young-residents-page)\.test\.ts$|scripts\/(build-catalog-pages|build-generated-previews|serve-pages)\.ts$|\.github\/workflows\/pages\.yml$)/;
const PAGES = /^(catalog\/|src\/|licenses\/|THIRD_PARTY_NOTICES\.md$|scripts\/|review\/|adapters\/blender\/|examples\/reconcile-file\.ts$|package\.json$|\.github\/workflows\/(pages|validate)\.yml$)/;
const DOCUMENTATION = /^docs\/|(^|\/)[^/]+\.md$/;

/** `worldSources` is empty for a suite that needs none, so the workflow's step condition reads it as false. */
export type BlenderJob = {
  /** The job's name: the suite, or for a split suite the suite and the test file, as in `oracles/tree`. */
  name: string;
  suite: string; lfs: string; timeout: number; ktx: boolean; worldSources: WorldSources | ""; tests: string;
  /** A digest of the content the job reads (withInputs); the same digest means the same files, tests and setup. */
  inputs?: string;
};

const job = ({ suite, lfs, timeout, ktx, worldSources }: BlenderSuite, tests: string, name = suite): BlenderJob =>
  ({ name, suite, lfs, timeout: timeout ?? 15, ktx: !!ktx, worldSources: worldSources ?? "", tests });

/** A suite's job for the `selected` tests of its `tests`, or with `split` one job per selected test file. */
function jobsOf(suite: BlenderSuite, tests: string[], selected: string[]): BlenderJob[] {
  if (selected.length === 0) return [];
  const directory = `${BLENDER_DIR}/${suite.suite}/`;
  if (suite.split) return selected.map((test) => job(suite, test, suite.suite + "/" + test.slice(directory.length).replace(/\.test\.ts$/, "")));
  return [job(suite, selected.length === tests.length ? directory : selected.join(" "))];
}

export type CiPlan = {
  os: string[];
  /** The check job of each platform in `os` with its inputs digest (checkJobs); the command line fills it in. */
  checks?: CheckJob[];
  blender: BlenderJob[];
  "selected-bundle-consumer": boolean;
  /**
   * The rolling releases whose own sources a pull request changed (#691), built and loaded through the game's
   * loaders before merge. A change to the files every release shares (SHARED_SOURCES: the lockfile, the packer)
   * would rebuild all of them, so it is left to the same check in the publish job, which still runs before upload.
   */
  releases: ReleaseJob[];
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
const BLENDER_JOB = ["scripts/fetch-world-sources.ts", "scripts/install-mtree.ts", "src/mtree.ts", "scripts/install-coacd.ts", "src/coacd.ts"];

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

/** A script that only renders pictures of a kit for people to look at. */
const REVIEW_SCRIPT = /^adapters\/blender\/([a-z0-9_]+)_review\.py$/;

/**
 * Tools a person runs by hand, whose output is committed: no recipe, build or test loads them, so they run no Blender
 * job. The hair kit's build and tests read the assets/authored/hair-kit.blend this one wrote, not the script.
 * Named without their ending: a closure with this file would include a script it names in full.
 */
export const HAND_TOOLS = ["hair_kit_author"].map((name) => `adapters/blender/${name}.py`);

/** A Blender adapter no test's closure reaches is loaded some other way, so it counts for every job. Not a review script or a hand tool: no build loads one. */
const countsForAll = (file: string, reached: Set<string>) =>
  file.startsWith("adapters/blender/") && !covers(reached, file) && !REVIEW_SCRIPT.test(file) && !HAND_TOOLS.includes(file);

/** Whether `file` is the review script of `suite`'s kit: `stunt_track_review.py` of `stunt-track` or `stunt-track-kit`. One a test reaches counts through its closure instead. */
function reviews(file: string, suite: string, reached: Set<string>): boolean {
  const kit = REVIEW_SCRIPT.exec(file)?.[1]?.replaceAll("_", "-");
  return kit !== undefined && (suite === kit || suite === `${kit}-kit`) && !covers(reached, file);
}

/** Each suite's tests, the source closure of every test, and all of those closures' paths together. */
export type BlenderSources = { suites: { suite: BlenderSuite; tests: string[] }[]; closures: Map<string, string[]>; reached: Set<string> };

/**
 * The directory every canonical payload lives in. src/catalog-storage.ts names it as the storage root, which put the
 * whole directory into the closure of every test that imports a payload: one new asset picked half of all tests
 * (#1340). A Blender test can only read a payload its job hydrated, so payloads count through the suite's `lfs`
 * globs and through the payload paths a source names one by one, not through the root.
 */
const STORAGE_ROOT = "assets/canonical";

/** The Geometry Nodes library: a core and one module per family. Joined, so a closure with this file does not include it. */
const NODE_LIBRARY = path.posix.join("adapters", "blender", "geometry_nodes");
/** Names Infinigen's own generators, some like the groups that stand in for them; no library group runs through it. */
const WORLD_SOURCES_FILE = "src/world-sources.ts";
/** The kind a saved graph gives a group, as in src/geometry-graph.ts, which this file must not import: the plan runs before `bun install`. */
export const groupKind = (name: string) => "geometry-nodes.group." + name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
/** A test that reads the library itself, or lists its groups for more than looking one up by name. */
const WHOLE_LIBRARY = /\bgeometryNodesSources\(|\bgeometryNodeFamilies\(|\bGEOMETRY_NODES_LIBRARY_PATH\b|\blistGeometry(?:NodeGroups|Operations)\((?!.*\.groups\.find\()/;

/** The groups each family module builds, from its `GROUPS`; undefined for a module whose list cannot be read. */
export function nodeFamilyGroups(root = ROOT): Map<string, string[] | undefined> {
  const names = readdirSync(path.join(root, NODE_LIBRARY)).filter((name) => name.endsWith(".py") && name !== "core.py").sort();
  return new Map(names.map((name) => {
    const text = readFileSync(path.join(root, NODE_LIBRARY, name), "utf8");
    const constants = new Map<string, string>();
    for (const [, left, right] of text.matchAll(/^([A-Z][A-Z0-9_]*(?:, [A-Z][A-Z0-9_]*)*) = (?:GROUPS = )?\(?("[^"\n]+"(?:, "[^"\n]+")*)\)?/gm)) {
      const values = [...right!.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
      const keys = left!.split(", ");
      if (keys.length === values.length) keys.forEach((key, index) => constants.set(key, values[index]!));
    }
    const list = /^(?:[A-Z][A-Z0-9_, ]* = )?GROUPS = \(([^()]*)\)/m.exec(text)?.[1]?.split(",").map((each) => each.trim()).filter(Boolean);
    const groups = list?.map((each) => /^"([^"]+)"$/.exec(each)?.[1] ?? constants.get(each));
    return [`${NODE_LIBRARY}/${name}`, groups?.length && groups.every((group) => group !== undefined) ? groups as string[] : undefined];
  }));
}

/**
 * A test's closure with the library narrowed to the core and the families of the groups its sources name. A run loads
 * the core and its group's family only, and a group's digest covers just those two, so another family changes nothing
 * in it; one new chair used to run every comparison again, the Tree's 50 minutes included. A source names a group as a
 * string or, in a saved graph, by its kind. The whole library stays when a test reads or lists it, when no group is
 * named, and for a family whose groups cannot be read. The recipes suite's geometry-nodes test always keeps all of it.
 */
export function narrowNodeLibrary(closure: string[], families: Map<string, string[] | undefined>, root = ROOT, read = (file: string) => readFileSync(path.join(root, file), "utf8")): string[] {
  if (!closure.includes(NODE_LIBRARY)) return closure;
  const texts = closure.filter((file) => /\.(ts|json)$/.test(file) && file !== WORLD_SOURCES_FILE).flatMap((file) => {
    try {
      return [{ file, text: read(file) }];
    } catch {
      return [];
    }
  });
  if (texts.some(({ file, text }) => file.startsWith("test/") && WHOLE_LIBRARY.test(text))) return closure;
  const names = (group: string) => texts.some(({ text }) => [group, groupKind(group)].some((name) => ['"', "'", "`"].some((quote) => text.includes(quote + name + quote))));
  const named = [...families].filter(([, groups]) => groups?.some(names)).map(([file]) => file);
  if (named.length === 0) return closure;
  const unread = [...families].filter(([, groups]) => !groups).map(([file]) => file);
  return [...new Set([...closure.filter((file) => file !== NODE_LIBRARY), `${NODE_LIBRARY}/core.py`, ...named, ...unread])].sort();
}

/** Read once per run: the plan picks tests from these closures and the inputs digests hash what they name. */
export function blenderSources(root = ROOT): BlenderSources {
  const suites = blenderSuites(root).map((suite) => ({ suite, tests: files(`${BLENDER_DIR}/${suite.suite}`, ".test.ts", root) }));
  const families = nodeFamilyGroups(root);
  const closures = new Map(suites.flatMap(({ tests }) => tests).map((test) => [test, narrowNodeLibrary(sourceClosure([test], root).filter((source) => source !== STORAGE_ROOT), families, root)]));
  return { suites, closures, reached: new Set([...closures.values()].flat()) };
}

/**
 * The two catalog manifests list every canonical source and where its payload is stored. A build script reads a whole
 * manifest and uses a few entries, so one new sound file used to count as a change to 38 of the 47 suites (#1340).
 * For the Blender jobs an entry counts through its payload path instead: a changed entry is a change under
 * `assets/canonical/<source>/`, which picks the suites whose `lfs` globs or closures name that path. Whether every
 * entry is well formed is `bun run check`'s business, and that runs on every change.
 */
const CATALOG_STORAGE = "catalog/storage.json";
const CATALOG_SOURCES = "catalog/sources.json";
const CATALOG = [CATALOG_STORAGE, CATALOG_SOURCES];
/** The text of each manifest, by path. */
export type CatalogTexts = Record<string, string | undefined>;

export function readCatalog(root = ROOT): CatalogTexts {
  return Object.fromEntries(CATALOG.map((file) => {
    try {
      return [file, readFileSync(path.join(root, file), "utf8")];
    } catch {
      return [file, undefined];
    }
  }));
}

/** A manifest as its entries by id (each as JSON text) and the text of everything else; undefined when it has another shape. */
type Manifest = { rest: string; entries: Map<string, string> };
function manifest(file: string, text: string | undefined): Manifest | undefined {
  if (text === undefined) return undefined;
  const [list, id] = file === CATALOG_STORAGE ? ["entries", "sourceId"] : ["sources", "id"];
  try {
    const data = JSON.parse(text) as Record<string, unknown>;
    const rows = data[list!];
    if (!Array.isArray(rows)) return undefined;
    const entries = new Map<string, string>();
    for (const row of rows as Record<string, unknown>[]) {
      const key = row?.[id!];
      if (typeof key !== "string" || entries.has(key)) return undefined;
      entries.set(key, JSON.stringify(row));
    }
    return { rest: JSON.stringify({ ...data, [list!]: null }), entries };
  } catch {
    return undefined;
  }
}

/** Where a source's payload is stored, from a storage manifest's entry. */
function storedPath(storage: Manifest | undefined, id: string): string | undefined {
  const entry = storage?.entries.get(id);
  const stored = entry === undefined ? undefined : (JSON.parse(entry) as { path?: unknown }).path;
  return typeof stored === "string" ? stored : undefined;
}

/**
 * The payload paths that stand for a change to a catalog manifest: those of every entry that differs between `before`
 * and `after`. Undefined when the change cannot be scoped to entries: the file is not a manifest, a manifest does not
 * parse, something outside the entries differs, or a changed source stores no payload. The manifest then counts as a
 * whole, as it did before.
 */
export function catalogChange(file: string, before: CatalogTexts, after: CatalogTexts): string[] | undefined {
  if (!CATALOG.includes(file)) return undefined;
  const [old, now] = [manifest(file, before[file]), manifest(file, after[file])];
  if (!old || !now || old.rest !== now.rest) return undefined;
  // A manifest that did not change is not in `before`: its entries are the same on both sides.
  const storages = [manifest(CATALOG_STORAGE, before[CATALOG_STORAGE] ?? after[CATALOG_STORAGE]), manifest(CATALOG_STORAGE, after[CATALOG_STORAGE])];
  const paths = new Set<string>();
  for (const id of new Set([...old.entries.keys(), ...now.entries.keys()])) {
    if (old.entries.get(id) === now.entries.get(id)) continue;
    const stored = storages.map((storage) => storedPath(storage, id)).filter((each): each is string => each !== undefined);
    if (stored.length === 0) return undefined;
    for (const each of stored) paths.add(each);
  }
  return [...paths].sort();
}

/** The tests a job runs and the predicate for "a change to this path picks the job", shared by its inputs and its digest. */
function jobSources(job: BlenderJob, root: string, sources: BlenderSources): (file: string) => boolean {
  const tests = job.tests.endsWith("/") ? sources.suites.find(({ suite }) => suite.suite === job.suite)?.tests : job.tests.split(" ");
  if (!tests?.length) throw new Error(`no tests for the Blender suite ${job.suite}`);
  const named = new Set([...VALIDATION, ...RUNTIME, ...BLENDER_RUNTIME, ...BLENDER_JOB, `${BLENDER_DIR}/${job.suite}/${SUITE_FILE}`]);
  for (const test of tests) {
    const closure = sources.closures.get(test);
    if (!closure) throw new Error(`${test} is not a test of a Blender suite`);
    for (const source of closure) named.add(source);
  }
  const payloads = job.lfs ? job.lfs.split(",").map((pattern) => new Bun.Glob(pattern)) : [];
  return (file) =>
    covers(named, file) || payloads.some((glob) => glob.match(file)) ||
    countsForAll(file, sources.reached) || reviews(file, job.suite, sources.reached);
}

/**
 * The tracked files a job's digest covers, in git's order: every file that could pick the job. Those are the files
 * blenderPlan looks at (the validation, runtime and Blender runtime files, the closures of the job's tests, its
 * suite.json and canonical payloads, the Blender adapters no closure reaches, its kit's review script) and BLENDER_JOB.
 * A release's data file is in when its build script is, as in the plan.
 */
export function inputFiles(job: BlenderJob, root = ROOT, blobs = trackedBlobs(root), sources = blenderSources(root)): string[] {
  const picks = jobSources(job, root, sources);
  return [...blobs.keys()].filter((file) => withReleaseScripts([file], root).some(picks));
}

/**
 * What a catalog manifest contributes to a job's digest. For a job that reads the manifest (`reads`): everything
 * outside its entries, the entries whose payload path picks the job, and the sources that store no payload, as in
 * catalogChange. For any other job only the entries whose payload path picks it, because a change to one of those
 * picks the job through its `lfs` globs. Undefined for a manifest that does not parse; it then counts by its blob
 * where the job reads it.
 */
function catalogParts(catalog: CatalogTexts): (file: string, reads: boolean, picks: (file: string) => boolean) => string | undefined {
  const manifests = new Map(CATALOG.map((file) => [file, manifest(file, catalog[file])]));
  const storage = manifests.get(CATALOG_STORAGE);
  const stored = new Map([...(storage?.entries.keys() ?? [])].map((id) => [id, storedPath(storage, id)]));
  return (file, reads, picks) => {
    const own = manifests.get(file);
    if (!own || !storage) return undefined;
    const kept = [...own.entries].filter(([id]) => {
      const payload = stored.get(id);
      return payload === undefined ? reads : picks(payload);
    });
    return JSON.stringify([reads ? own.rest : "", kept.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))]);
  };
}

/**
 * Each job with `inputs`: a digest over the job's own settings and the content of each of its inputFiles, by blob,
 * or for a catalog manifest by the entries the job can use. Tools the job downloads without a pin in the repository
 * (FFmpeg, Bun) are not in it; the action's retention limit and the nightly run, which never skips, cover those.
 */
export function withInputs(jobs: BlenderJob[], root = ROOT, blobs = trackedBlobs(root), sources = blenderSources(root), catalog = readCatalog(root)): BlenderJob[] {
  const part = catalogParts(catalog);
  return jobs.map((job) => {
    const picks = jobSources(job, root, sources);
    const hasher = new Bun.CryptoHasher("sha256");
    hasher.update(JSON.stringify([job.suite, job.tests, job.lfs, job.ktx, job.worldSources]));
    const read = inputFiles(job, root, blobs, sources);
    for (const file of read) hasher.update(`\0${file}\0${part(file, true, picks) ?? blobs.get(file)}`);
    // An entry whose payload picks the job counts even when none of the job's tests names the manifest.
    for (const file of CATALOG) {
      if (!read.includes(file)) hasher.update(`\0${file}\0${part(file, false, picks) ?? ""}`);
    }
    return { ...job, inputs: hasher.digest("hex") };
  });
}

/** A release-consumer job: the release's plan entry and, from the command line, the digest of what its job reads. */
export type ReleaseJob = PlanEntry & { inputs?: string };

/** What every release-consumer job runs or reads besides the release's own sources: its steps, their scripts and the game's loaders. */
const RELEASE_JOB = [
  ".github/workflows/validate.yml", ".github/actions/build-release", "scripts/game-loaders", "consumers/mmorpg-native", "assets/authored",
  "stability/processors.json", "stability/processor-cargo-patch.toml", "adapters/blender/release.json",
];
const RELEASE_SCRIPTS = [
  "publish-release", "check-game-loaders", "generation-cache", "repeatable-blender", "install-blender", "install-ffmpeg", "install-mtree", "install-coacd", "fetch-world-sources",
].map((name) => `scripts/${name}.ts`);

/**
 * The tracked files a release-consumer job's digest covers: every file that could pick the job (releaseSources), what
 * all of these jobs share, and for a Blender build the adapters no test reaches, which may be loaded some other way.
 */
export function releaseInputFiles(entry: PlanEntry, root = ROOT, blobs = trackedBlobs(root), sources = blenderSources(root), scripts = sourceClosure(RELEASE_SCRIPTS, root)): string[] {
  // The scripts name the payloads' root for the releases that read payloads; those have it in their own sources.
  const named = new Set([...RUNTIME, ...RELEASE_JOB, ...scripts.filter((source) => source !== STORAGE_ROOT), ...releaseSources(rollingRelease(entry.release), root)]);
  return [...blobs.keys()].filter((file) => covers(named, file) || (entry.blender && countsForAll(file, sources.reached)));
}

/**
 * Each release with `inputs`, as withInputs does for the Blender jobs, so validate.yml can skip a build whose exact
 * inputs already passed. The job itself adds the live release it compares with, which is not in the repository.
 */
export function withReleaseInputs(entries: PlanEntry[], root = ROOT, blobs = trackedBlobs(root), sources = blenderSources(root)): ReleaseJob[] {
  if (entries.length === 0) return [];
  const scripts = sourceClosure(RELEASE_SCRIPTS, root);
  return entries.map((entry) => {
    const hasher = new Bun.CryptoHasher("sha256");
    hasher.update(JSON.stringify(entry));
    for (const file of releaseInputFiles(entry, root, blobs, sources, scripts)) hasher.update(`\0${file}\0${blobs.get(file)}`);
    return { ...entry, inputs: hasher.digest("hex") };
  });
}

/** The platforms whose `bun run check` job `changed` needs: all three for the package's own code and tests or the runtime, else Linux. */
export function osPlan(changed: string[] | "all", root = ROOT): string[] {
  if (unknown(changed)) return ALL_OS;
  const code = withReleaseScripts(changed, root).filter((file) => !DOCUMENTATION.test(file));
  const contract = code.filter((file) => !PAGES_ONLY.test(file));
  return contract.some((file) => CROSS_PLATFORM.test(file)) || matches(RUNTIME, code) ? ALL_OS : ["ubuntu-latest"];
}

export type CheckJob = { os: string; inputs: string };

/**
 * Each platform's check job with a digest of what could pick it. Linux runs on every change, so its digest is every
 * tracked file. macOS and Windows run only for the files osPlan names, so their digest is those files: a merge that
 * touched only kits, docs or the gallery in between leaves it alone.
 */
export function checkJobs(platforms: string[], root = ROOT, blobs = trackedBlobs(root)): CheckJob[] {
  const everywhere = [...blobs.keys()].filter((file) => osPlan([file], root).length > 1);
  return platforms.map((os) => {
    const hasher = new Bun.CryptoHasher("sha256");
    hasher.update(os);
    for (const file of os === "ubuntu-latest" ? blobs.keys() : everywhere) hasher.update(`\0${file}\0${blobs.get(file)}`);
    return { os, inputs: hasher.digest("hex") };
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
 * than none; a review script runs only its kit's suite, if there is one, and a hand tool runs none. A suite's own
 * suite.json or canonical payloads run that whole suite. `catalog` maps a changed catalog manifest to the payload paths
 * of its changed entries.
 */
export function blenderPlan(changed: string[] | "all", root = ROOT, sources?: BlenderSources, catalog?: Map<string, string[]>): BlenderJob[] {
  if (unknown(changed)) {
    return blenderSuites(root).flatMap((suite) => {
      const tests = files(`${BLENDER_DIR}/${suite.suite}`, ".test.ts", root);
      return jobsOf(suite, tests, tests);
    });
  }
  // A catalog manifest whose change is known entry by entry counts as those entries' payload paths (catalogChange).
  const code = [...new Set(withReleaseScripts(changed, root).filter((file) => !DOCUMENTATION.test(file)).flatMap((file) => catalog?.get(file) ?? [file]))];
  const { suites, closures, reached } = sources ?? blenderSources(root);
  const allBlender = matches(RUNTIME, code) || matches(BLENDER_RUNTIME, code) ||
    code.some((file) => countsForAll(file, reached));
  return suites.flatMap(({ suite, tests }) => {
    const whole = allBlender || lfsMatches(suite.lfs, code) || code.includes(`${BLENDER_DIR}/${suite.suite}/${SUITE_FILE}`) ||
      code.some((file) => reviews(file, suite.suite, reached));
    const selected = whole ? tests : tests.filter((test) => matches(closures.get(test)!, code));
    return jobsOf(suite, tests, selected);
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

/** `changed` with package.json replaced by the files its `exports` entries name, when nothing else in it changed (#1453). */
export function namedByExports(changed: string[], before: string | undefined, after: string): string[] {
  const exported = before !== undefined && changed.includes("package.json") ? exportedFiles(before, after) : undefined;
  if (!exported?.only || exported.files.length === 0) return changed;
  return [...new Set([...changed.filter((file) => file !== "package.json"), ...exported.files])];
}

/** The jobs `changed` can affect, or every job when the change set is unknown. */
export function ciPlan(changed: string[] | "all", root = ROOT, sources?: BlenderSources, catalog?: Map<string, string[]>): CiPlan {
  if (unknown(changed)) return everything(root);
  // The Pages build reads no release data, so Pages follows the listed paths only.
  const listed = changed;
  const blender = blenderPlan(listed, root, sources, catalog);
  changed = withReleaseScripts(changed, root);
  const code = changed.filter((file) => !DOCUMENTATION.test(file));
  const contract = code.filter((file) => !PAGES_ONLY.test(file));
  const runtime = matches(RUNTIME, code);

  const hydrated = files("test/hydrated", ".ts", root);
  const python = files("scripts", ".py", root);
  return {
    os: osPlan(listed, root),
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
    `check=${JSON.stringify({ include: plan.checks ?? plan.os.map((os) => ({ os, inputs: "" })) })}`,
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
  // The manifests as they were before the change, as far as the caller could get them (scripts/ci-impact.sh).
  let before: CatalogTexts = {}, manifestBefore: string | undefined;
  if (args[0] === "--catalog-before" && args[1]) {
    before = readCatalog(path.resolve(args[1]));
    try { manifestBefore = readFileSync(path.join(args[1], "package.json"), "utf8"); } catch {}
    args.splice(0, 2);
  }
  let changed: string[] | "all";
  if (args.length === 1 && args[0] === "--all") changed = "all";
  else if (args.length === 2 && args[0] === "--changed") {
    const listed = (await Bun.file(args[1]!).text()).split("\n").map((line) => line.trim()).filter(Boolean);
    changed = namedByExports(listed, manifestBefore, readFileSync(path.join(ROOT, "package.json"), "utf8"));
  } else throw new Error("usage: bun scripts/ci-plan.ts [--branch] [--catalog-before <root holding the old catalog/ and package.json>] --all | --changed <file>");
  const sources = blenderSources();
  const blobs = trackedBlobs();
  const after = readCatalog();
  const catalog = new Map<string, string[]>();
  for (const file of changed === "all" ? [] : changed) {
    const scoped = catalogChange(file, before, after);
    if (scoped) catalog.set(file, scoped);
  }
  const planned = ciPlan(changed, ROOT, sources, catalog);
  process.stdout.write(stepOutputs({
    ...planned,
    blender: withInputs(planned.blender, ROOT, blobs, sources, after),
    checks: checkJobs(planned.os, ROOT, blobs),
    releases: branch ? [] : withReleaseInputs(planned.releases, ROOT, blobs, sources),
  }, { branch }));
}
