import { expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, join, resolve } from "node:path";
import {
  BLENDER_SUITES, blenderPlan, blenderSources, blenderSuites, catalogChange, checkJobs, ciPlan, HAND_TOOLS, inputFiles, namedByExports, osPlan, readCatalog, groupKind, narrowNodeLibrary, nodeFamilyGroups,
  releaseInputFiles, trackedBlobs, withInputs, withReleaseInputs, WORLD_SOURCES, type BlenderJob, type CatalogTexts,
} from "../scripts/ci-plan.ts";
import { planEntry, releaseSources, ROLLING_RELEASES, rollingRelease } from "../scripts/publish-release.ts";
import { sourceClosure } from "../scripts/source-closure.ts";
import { geometryGroupKind } from "../src/geometry-graph.ts";

// Each test shells out to scripts/ci-impact.sh, which walks the tree with git; the slower
// macOS and Windows runners (and a busy Linux one) take 5-8 s, past bun's 5 s default.
setDefaultTimeout(30_000);

const classify = (rows: string[], event: Record<string, string> = {}, cwd?: string) => {
  const root = mkdtempSync(join(tmpdir(), "asset-ci-impact-"));
  try {
    writeFileSync(join(root, "paths.tsv"), `${rows.join("\n")}\n`);
    writeFileSync(join(root, "gh"), '#!/bin/sh\ncat "$(dirname "$0")/paths.tsv"\n', {
      mode: 0o755,
    });
    const output = join(root, "output");
    const result = spawnSync("bash", [resolve("scripts/ci-impact.sh")], {
      encoding: "utf8",
      cwd,
      env: {
        ...process.env,
        PATH: `${root}${delimiter}${process.env.PATH ?? ""}`,
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_REPOSITORY: "fixture/asset-tooling",
        GITHUB_OUTPUT: output,
        RUNNER_TEMP: root,
        PR_NUMBER: "1",
        PR_CHANGED_FILES: String(rows.length),
        ...event,
      },
    });
    expect(result.status).toBe(0);
    const outputs = Object.fromEntries(readFileSync(output, "utf8").trim().split("\n").map((line) => {
      const at = line.indexOf("=");
      return [line.slice(0, at), line.slice(at + 1)];
    }));
    return { ...outputs, os: JSON.parse(outputs.os!), skipped: JSON.parse(outputs["allow-skipped"]!) } as Record<string, any>;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

const ALL_OS = ["ubuntu-latest", "macos-latest", "windows-latest"];
const SCOPED = ["selected-bundle-consumer", "release-consumer", "blender-script", "canonical-storage", "processing-contract", "stability-validation", "pages-validation"];
// A split suite has one job per test file; their tests are listed together under the suite.
const blenderTests = (changed: string[]) => {
  const suites: Record<string, string[]> = {};
  for (const { suite, tests } of ciPlan(changed).blender) (suites[suite] ??= []).push(...tests.split(" "));
  return suites;
};

test("documentation-only changes run only the Linux check", () => {
  const plan = classify(["docs/architecture.md\t"]);
  expect(plan.os).toEqual(["ubuntu-latest"]);
  expect(plan.skipped).toEqual(SCOPED);
});

test("gallery changes require Pages without the other platforms or contracts", () => {
  const plan = classify(["src/catalog-pages-site.ts\t"]);
  expect(plan.os).toEqual(["ubuntu-latest"]);
  expect(plan.skipped).toEqual(SCOPED.filter((job) => job !== "pages-validation"));
});

test("a source-to-documentation rename keeps source validation required", () => {
  const plan = classify(["docs/retired.md\tsrc/core.ts"]);
  expect(plan.os).toEqual(ALL_OS);
  expect(plan.stability).toBe("true");
  expect(plan.pages).toBe("true");
  expect(plan["blender-enabled"]).toBe("true");
});

test("test-only changes run every platform without Stability, Pages or Blender", () => {
  const plan = classify(["test/core.test.ts\t"]);
  expect(plan.os).toEqual(ALL_OS);
  expect(plan.skipped).toEqual(SCOPED);
});

test("Stability manifest changes require the contracts on Linux only", () => {
  const plan = classify(["stability/consumers.json\t"]);
  expect(plan.os).toEqual(["ubuntu-latest"]);
  expect(plan.skipped).toEqual(["selected-bundle-consumer", "release-consumer", "blender-script", "canonical-storage", "pages-validation"]);
});

test("pushes, validation edits and runtime changes run every job", () => {
  for (const changed of ["all", [".github/workflows/validate.yml"], ["scripts/ci-plan.ts"], ["bun.lock"]] as const) {
    const plan = ciPlan(changed === "all" ? "all" : [...changed]);
    expect(plan.os).toEqual(ALL_OS);
    // Every suite whole: one job for it, or for a split suite one job for each of its test files.
    expect([...new Set(plan.blender.map(({ suite }) => suite))]).toEqual(BLENDER_SUITES.map(({ suite }) => suite));
    for (const { suite, split } of BLENDER_SUITES) {
      const tests = plan.blender.filter((job) => job.suite === suite).map((job) => job.tests);
      const files = readdirSync(`test/blender/${suite}`, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".test.ts")).sort();
      expect(tests, suite).toEqual(split ? files.map((name) => `test/blender/${suite}/${name.replaceAll("\\", "/")}`) : [`test/blender/${suite}/`]);
    }
    expect(plan["canonical-storage"] && plan["selected-bundle-consumer"] && plan.stability).toBe(true);
  }
});

test("a Blender recipe runs only the tests that load it, on Linux", () => {
  expect(blenderTests(["adapters/blender/corn.py"])).toEqual({ recipes: ["test/blender/recipes/corn-recipes.test.ts"] });
  expect(blenderTests(["adapters/blender/outpost.py"])["outpost-kit"]).toEqual(["test/blender/outpost-kit/"]);
  expect(blenderTests(["adapters/blender/outpost.py"]).gravestones).toBeUndefined();
  const plan = ciPlan(["adapters/blender/corn.py"]);
  expect(plan.os).toEqual(["ubuntu-latest"]);
  expect(plan.stability || plan["selected-bundle-consumer"]).toBe(false);
});

test("a helper a recipe loads at runtime selects every kit that loads it", () => {
  expect(blenderTests(["adapters/blender/kit_common.py"]).kits).toEqual(expect.arrayContaining([
    "test/blender/kits/crypt-kit.test.ts",
  ]));
  expect(blenderTests(["adapters/blender/kit_common.py"])["outpost-kit"]).toBeDefined();
});

test("a module in a directory a test names selects that test, not every suite", () => {
  // src/geometry-nodes.ts names the Geometry Nodes library directory and lists its family modules at runtime.
  for (const file of ["adapters/blender/geometry_nodes/starter.py", "adapters/blender/geometry_nodes/core.py"]) {
    expect(blenderTests([file]).recipes).toEqual(expect.arrayContaining(["test/blender/recipes/geometry-nodes.test.ts"]));
  }
});

test("a node family runs the tests that name one of its groups, and those that read the whole library", () => {
  const library = "adapters/blender/geometry_nodes";
  const picked = (file: string) => {
    const suites: Record<string, string[]> = {};
    for (const { suite, tests } of blenderPlan([file], undefined, SOURCES())) (suites[suite] ??= []).push(...tests.split(" "));
    return suites;
  };
  const oracles = (family: string) => picked(`${library}/${family}.py`).oracles?.map((file) => file.slice("test/blender/oracles/".length, -".test.ts".length));
  expect(oracles("furniture")).toEqual(["bench", "chair", "sofa", "table"]);
  expect(oracles("trees")).toEqual(["tree"]);
  expect(oracles("buildings")).toEqual(["town-house"]);
  expect(oracles("core")).toEqual(readdirSync("test/blender/oracles").filter((name) => name.endsWith(".test.ts")).map((name) => name.slice(0, -".test.ts".length)).sort());
  expect(picked(`${library}/rocks.py`)["limestone-rocks"]).toEqual(["test/blender/limestone-rocks/"]);
  expect(picked(`${library}/furniture.py`)["limestone-rocks"]).toBeUndefined();
  // Every family, one still to come included, runs the tests that read or list the library.
  for (const family of [...nodeFamilyGroups().keys(), `${library}/a_family_to_come.py`]) {
    expect(picked(family).recipes, family).toEqual(expect.arrayContaining(["geometry-nodes", "mesh-operations", "shader-materials", "studio-lods"].map((name) => `test/blender/recipes/${name}.test.ts`)));
  }
});

test("a test's node families are read from the group names in its sources, and stay whole in doubt", () => {
  const library = "adapters/blender/geometry_nodes", families = new Map([["trees", ["Tree"]], ["rocks", ["Bedded Rock"]], ["odd", undefined]].map(([name, groups]) => [`${library}/${name}.py`, groups as string[] | undefined]));
  const narrow = (text: string, file = "test/a.test.ts") => narrowNodeLibrary([library, file], families, ".", () => text).filter((source) => source.startsWith(library)).map((source) => source.slice(library.length + 1));
  expect(narrow('run("Tree")')).toEqual(["core.py", "odd.py", "trees.py"]);
  expect(narrow('{"kind": "geometry-nodes.group.bedded-rock"}', "a.workflow.json")).toEqual(["core.py", "odd.py", "rocks.py"]);
  expect(narrow('listGeometryNodeGroups(options)).groups.find(({ name }) => name === "Tree")')).toEqual(["core.py", "odd.py", "trees.py"]);
  for (const text of ["run(name)", 'run("Tree"); listGeometryOperations(options)', 'run("Tree"); geometryNodesSources()']) expect(narrow(text), text).toEqual([""]);
  // Every module's groups can be read, and a graph's kinds are the ones src/geometry-graph.ts gives them.
  for (const [file, groups] of nodeFamilyGroups()) {
    expect(groups, file).toBeDefined();
    for (const group of groups!) expect(groupKind(group)).toBe(geometryGroupKind(group));
  }
});

test("a Blender adapter no test reaches, or the Blender runtime, runs every suite", () => {
  for (const file of ["adapters/blender/script_runner.py", "adapters/blender/release.json"]) {
    expect(Object.keys(blenderTests([file]))).toEqual(BLENDER_SUITES.map(({ suite }) => suite));
  }
});

test("a review script runs its own kit's suite, or none, and nothing else reads one", () => {
  const { reached } = SOURCES();
  const scripts = readdirSync("adapters/blender").filter((name) => name.endsWith("_review.py")).map((name) => `adapters/blender/${name}`);
  const unread = scripts.filter((script) => !reached.has(script));
  // The whole suite, by the kit's name with or without "kit".
  for (const [script, suite] of [["stunt_track", "stunt-track-kit"], ["household_kit", "household-kit"]] as const) {
    expect(unread).toContain(`adapters/blender/${script}_review.py`);
    expect(blenderPlan([`adapters/blender/${script}_review.py`], undefined, SOURCES())).toEqual(blenderPlan([`test/blender/${suite}/suite.json`], undefined, SOURCES()));
  }
  expect(blenderPlan(["adapters/blender/no_such_kit_review.py"], undefined, SOURCES())).toEqual([]);
  // One a test reads still runs that test, as grip_review.py does, whose name is no suite's.
  expect(blenderTests(["adapters/blender/grip_review.py"])).toHaveProperty("anatomical-humans");
  // Only a job its change picks has it in its digest, so a new review picture leaves the other jobs' passes alone.
  const digests = (file: string) => blenderPlan("all").filter((job) => inputFiles(job, undefined, new Map([[file, "100644 0"]]), SOURCES()).length > 0).map((job) => job.name);
  expect(digests("adapters/blender/stunt_track_review.py")).toEqual(["stunt-track-kit"]);
  // The rule holds because no recipe and no release build loads one.
  const builds = sourceClosure(ROLLING_RELEASES.map((release) => release.script), resolve("."));
  expect(unread.filter((script) => builds.includes(script))).toEqual([]);
});

test("a hand tool runs no Blender job, and nothing reads one", () => {
  const { reached } = SOURCES();
  const builds = sourceClosure(ROLLING_RELEASES.map((release) => release.script), resolve("."));
  for (const tool of HAND_TOOLS) {
    expect(BLOBS().has(tool), `${tool} is tracked`).toBe(true);
    // The rule holds because no test and no release build loads one; one that does belongs off the list.
    expect(reached.has(tool), `a test reaches ${tool}`).toBe(false);
    expect(builds, `a release build loads ${tool}`).not.toContain(tool);
    expect(blenderPlan([tool], undefined, SOURCES())).toEqual([]);
    expect(blenderPlan("all").filter((job) => inputFiles(job, undefined, new Map([[tool, "100644 0"]]), SOURCES()).length > 0)).toEqual([]);
  }
  // No other adapter names one either, which the closures would not show for a script loaded by its file name.
  const scripts = [...BLOBS().keys()].filter((file) => file.startsWith("adapters/blender/") && file.endsWith(".py") && !HAND_TOOLS.includes(file));
  const names = HAND_TOOLS.map((tool) => basename(tool, ".py"));
  expect(scripts.filter((file) => names.some((name) => readFileSync(file, "utf8").includes(name)))).toEqual([]);
  // What the hair tool writes still runs the kit's suite, and an unlisted script still runs every job.
  expect(blenderTests(["assets/authored/hair-kit.blend"])).toHaveProperty("hair");
  expect(blenderPlan(["adapters/blender/no_such_author.py"], undefined, SOURCES())).toEqual(blenderPlan("all"));
});

test("a suite's canonical payload runs that whole suite", () => {
  expect(blenderTests(["assets/canonical/poly-haven.broken-wall-diff-2k-jpg/broken_wall_diff_2k.jpg"])["settlement-facades"]).toEqual(["test/blender/settlement-facades/"]);
});

test("every Blender suite directory has its own suite.json", () => {
  const dirs = readdirSync("test/blender", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  expect(BLENDER_SUITES.map(({ suite }) => suite)).toEqual(dirs);
  expect(BLENDER_SUITES.find(({ suite }) => suite === "settlement-facades")).toMatchObject({ timeout: 90, ktx: true });
});

test("a suite's job fetches the outside tools its suite.json names, and no other suite's does (#1310)", () => {
  const needs = Object.fromEntries(ciPlan("all").blender.map(({ suite, worldSources }) => [suite, worldSources]));
  // The comparisons of docs/oracle-parity.md run Infinigen; the tree kit grows with Modular Tree alone.
  expect(needs.oracles).toBe("infinigen");
  expect(needs["greyhaven-trees"]).toBe("mtree");
  // Empty, so the workflow's `if: matrix.worldSources` is false.
  expect(needs.recipes).toBe("");
  expect(Object.values(needs).every((need) => ["", ...WORLD_SOURCES].includes(need))).toBe(true);
  // A selected test carries its suite's need as the whole suite does.
  expect(ciPlan(["test/blender/oracles/terrain.test.ts"]).blender).toEqual([
    expect.objectContaining({ name: "oracles/terrain", suite: "oracles", worldSources: "infinigen", tests: "test/blender/oracles/terrain.test.ts" }),
  ]);
});

test("a suite.json with an unknown key or an unknown outside tool is refused", () => {
  const root = mkdtempSync(join(tmpdir(), "asset-ci-suite-"));
  try {
    mkdirSync(join(root, "test/blender/one"), { recursive: true });
    const write = (data: object) => writeFileSync(join(root, "test/blender/one/suite.json"), JSON.stringify(data));
    write({ lfs: [], worldSources: "all" });
    expect(blenderSuites(root)).toEqual([{ suite: "one", lfs: "", worldSources: "all" }]);
    write({ lfs: [], worldSources: "blender" });
    expect(() => blenderSuites(root)).toThrow("worldSources must be one of mtree, all, infinigen");
    write({ lfs: [], worldSource: "all" });
    expect(() => blenderSuites(root)).toThrow("unknown keys worldSource");
    write({ lfs: [], split: true });
    expect(blenderSuites(root)).toEqual([{ suite: "one", lfs: "", split: true }]);
    write({ lfs: [], split: "yes" });
    expect(() => blenderSuites(root)).toThrow("split must be true or false");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a split suite runs one job per test file, each named after its file (#1315)", () => {
  const all = ciPlan("all").blender;
  const oracles = all.filter(({ suite }) => suite === "oracles");
  const files = readdirSync("test/blender/oracles").filter((name) => name.endsWith(".test.ts")).sort();
  expect(oracles.map(({ name }) => name)).toEqual(files.map((name) => `oracles/${name.replace(".test.ts", "")}`));
  expect(oracles.map(({ tests }) => tests)).toEqual(files.map((name) => `test/blender/oracles/${name}`));
  // Every job of the suite keeps the suite's setup, and job names are unique across the run.
  for (const each of oracles) expect(each).toMatchObject({ worldSources: "infinigen", lfs: "" });
  expect(new Set(all.map(({ name }) => name)).size).toBe(all.length);
  // Another suite is one job named after the suite.
  expect(all.find(({ suite }) => suite === "gravestones")).toMatchObject({ name: "gravestones", tests: "test/blender/gravestones/" });

  // A change picks only the files that read it: the Town House's measuring code is not the Tree's.
  expect(blenderPlan(["test/blender/oracles/town-house-measure.ts"], undefined, SOURCES()).map(({ name }) => name)).toEqual(["oracles/town-house"]);
  // The suite's own settings file runs every file of it.
  expect(blenderPlan(["test/blender/oracles/suite.json"], undefined, SOURCES()).map(({ name }) => name)).toEqual(oracles.map(({ name }) => name));

  const workflow = readFileSync(".github/workflows/validate.yml", "utf8").replaceAll("\r\n", "\n");
  expect(workflow).toContain("name: blender-script (${{ matrix.name }})");
  expect(workflow).toContain("check: blender-script-${{ matrix.name }}");
});

test("one kit's own data runs only that kit's tests (#574)", () => {
  // A suite's suite.json runs that whole suite and no other.
  expect(blenderTests(["test/blender/gravestones/suite.json"])).toEqual({ gravestones: ["test/blender/gravestones/"] });
  // A release file (its runner needs and cost budget) runs the tests that build that release.
  expect(blenderTests(["releases/spike-traps.json"])).toEqual({ kits: ["test/blender/kits/spike-traps.test.ts"] });
  expect(blenderTests(["releases/gravestones.json"])).toEqual({ gravestones: ["test/blender/gravestones/"] });
  const plan = ciPlan(["releases/spike-traps.json", "test/blender/gravestones/suite.json"]);
  expect(plan.os).toEqual(["ubuntu-latest"]);
  expect(plan["canonical-storage"] || plan["selected-bundle-consumer"] || plan.stability || plan.pages).toBe(false);
});

test("a pull request builds and loads the releases whose own sources it changed (#691)", () => {
  expect(ciPlan(["releases/spike-traps.json"]).releases.map(({ release }) => release)).toEqual(["spike-traps"]);
  // The files every release shares are left to the publish job's check; so are full runs.
  expect(ciPlan(["bun.lock"]).releases).toEqual([]);
  expect(ciPlan(["scripts/pack-asset-bundle.ts"]).releases).toEqual([]);
  expect(ciPlan("all").releases).toEqual([]);
  expect(ciPlan(["docs/architecture.md"]).releases).toEqual([]);
});

test("a release file the tree no longer holds counts as a change to the release loader", () => {
  expect(blenderTests(["releases/retired-kit.json"])).toEqual(blenderTests(["scripts/release-data.ts"]));
  expect(Object.keys(blenderTests(["scripts/release-data.ts"]))).toEqual(expect.arrayContaining(["kits", "gravestones", "stunt-track-kit"]));
});

test("shared kit code still runs every kit it reaches", () => {
  const kitBundle = blenderTests(["src/kit-bundle.ts"]);
  expect(Object.keys(kitBundle).length).toBeGreaterThan(5);
  expect(blenderTests(["scripts/report-kit-costs.ts"]).kits).toEqual(expect.arrayContaining(["test/blender/kits/spike-traps.test.ts", "test/blender/kits/shooter-weapons.test.ts"]));
});

test("a push plans from its own diff, without the pull-request-only jobs", () => {
  const repo = mkdtempSync(join(tmpdir(), "asset-ci-push-"));
  try {
    const git = (...args: string[]) => {
      const result = spawnSync("git", ["-c", "user.name=ci", "-c", "user.email=ci@example.invalid", ...args], { cwd: repo, encoding: "utf8" });
      expect(result.status).toBe(0);
      return result.stdout.trim();
    };
    git("init", "-q");
    mkdirSync(join(repo, "releases"));
    writeFileSync(join(repo, "releases/spike-traps.json"), "{}\n");
    git("add", ".");
    git("commit", "-qm", "before");
    const before = git("rev-parse", "HEAD");
    writeFileSync(join(repo, "releases/spike-traps.json"), "{\"changed\": true}\n");
    git("commit", "-qam", "after");
    const plan = classify([], { GITHUB_EVENT_NAME: "push", BEFORE: before, GITHUB_SHA: git("rev-parse", "HEAD") }, repo);
    expect(plan.os).toEqual(["ubuntu-latest"]);
    expect(JSON.parse(plan.blender).include.map(({ tests }: { tests: string }) => tests)).toEqual(["test/blender/kits/spike-traps.test.ts"]);
    expect(plan.skipped).toEqual(SCOPED.filter((job) => job !== "blender-script"));
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("an unknown push parent, the schedule and a dispatch run everything but the pull-request-only jobs and release builds", () => {
  for (const event of [{ GITHUB_EVENT_NAME: "push", BEFORE: "0".repeat(40), GITHUB_SHA: "f".repeat(40) }, { GITHUB_EVENT_NAME: "schedule" }, { GITHUB_EVENT_NAME: "workflow_dispatch" }]) {
    const plan = classify([], event);
    expect(plan.os).toEqual(ALL_OS);
    expect([...new Set(JSON.parse(plan.blender).include.map(({ suite }: { suite: string }) => suite))]).toEqual(BLENDER_SUITES.map(({ suite }) => suite));
    expect(plan.skipped).toEqual(["release-consumer", "stability-validation", "pages-validation"]);
  }
});

for (const key of ["consumers", "processors"]) {
  test(`${key} workflow matrix emission rejects empty and invalid manifests`, () => {
    const workflow = readFileSync(".github/workflows/stability.yml", "utf8");
    const command = workflow.split("\n").find(
      (line) =>
        line.includes("node -e '") && line.includes(`stability/${key}.json`),
    );
    if (!command) throw new Error(`Missing actual ${key} matrix command`);
    const root = mkdtempSync(join(tmpdir(), "asset-stability-matrix-"));
    try {
      mkdirSync(join(root, "stability"));
      const output = join(root, "output");
      const manifest = join(root, "stability", `${key}.json`);
      const invalidManifests = [
        "{",
        "{}",
        JSON.stringify({ [key]: [] }),
        JSON.stringify({ [key]: {} }),
      ];
      for (const invalid of invalidManifests) {
        writeFileSync(manifest, invalid);
        writeFileSync(output, "");
        const result = spawnSync("bash", ["-e", "-c", command], {
          cwd: root,
          env: { ...process.env, GITHUB_OUTPUT: output },
        });
        expect(result.status).not.toBe(0);
        expect(readFileSync(output, "utf8")).toBe("");
      }
      const accepted = JSON.parse(readFileSync(`stability/${key}.json`, "utf8"));
      writeFileSync(manifest, JSON.stringify(accepted));
      const result = spawnSync("bash", ["-e", "-c", command], {
        cwd: root,
        env: { ...process.env, GITHUB_OUTPUT: output },
      });
      expect(result.status).toBe(0);
      expect(readFileSync(output, "utf8")).toBe(
        `matrix=${JSON.stringify({ include: accepted[key] })}\n`,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}

// The inputs digests that let validate.yml skip a Blender job whose exact inputs already passed (passed-before).
let sources: ReturnType<typeof blenderSources> | undefined;
let blobs: Map<string, string> | undefined;
const SOURCES = () => (sources ??= blenderSources());
const BLOBS = () => (blobs ??= trackedBlobs());
/** The tracked files with the content of one of them changed. */
const edited = (file: string) => {
  expect(BLOBS().has(file), file).toBe(true);
  return new Map(BLOBS()).set(file, `100644 ${"0".repeat(40)}`);
};
const inputsOf = (jobs: BlenderJob[], tracked = BLOBS()) =>
  Object.fromEntries(withInputs(jobs, undefined, tracked, SOURCES()).map(({ name, inputs }) => [name, inputs!]));

test("a Blender job's inputs digest follows the files its tests read, the job's setup and the tests it runs", () => {
  const corn = blenderPlan(["adapters/blender/corn.py"], undefined, SOURCES());
  expect(corn.map(({ tests }) => tests)).toEqual(["test/blender/recipes/corn-recipes.test.ts"]);
  const { recipes } = inputsOf(corn);
  expect(recipes).toMatch(/^[0-9a-f]{64}$/);
  expect(inputsOf(corn).recipes).toBe(recipes!);

  for (const file of [
    "adapters/blender/corn.py", "test/blender/recipes/corn-recipes.test.ts", "test/blender/recipes/suite.json",
    "package.json", "adapters/blender/release.json", ".github/workflows/validate.yml", "scripts/ci-plan.ts",
  ]) {
    expect(inputsOf(corn, edited(file)).recipes, file).not.toBe(recipes!);
  }
  // Another kit's release file and another workflow are not this job's: main gets a new one of those several times
  // a day, and each would otherwise make every job run again after the next merge.
  for (const file of [
    "adapters/blender/outpost.py", "test/blender/settlement-facades/suite.json", "test/blender/oracles/tree.test.ts", "src/browser/animation-viewer.ts",
    "releases/spike-traps.json", ".github/workflows/pages.yml",
  ]) {
    expect(inputsOf(corn, edited(file)).recipes, file).toBe(recipes!);
  }

  // A release's data file counts for the job that builds that release, as in the plan, and for no other.
  const traps = blenderPlan(["releases/spike-traps.json"], undefined, SOURCES());
  expect(traps.map(({ tests }) => tests)).toEqual(["test/blender/kits/spike-traps.test.ts"]);
  expect(inputsOf(traps, edited("releases/spike-traps.json")).kits).not.toBe(inputsOf(traps).kits!);
  expect(inputsOf(traps, edited("releases/shooter-sounds.json")).kits).toBe(inputsOf(traps).kits!);

  // The same suite with other tests is another job; every suite of a full run has a digest of its own.
  const all = inputsOf(blenderPlan("all"));
  expect(all.recipes).not.toBe(recipes!);
  expect(new Set(Object.values(all)).size).toBe(blenderPlan("all").length);

  // A canonical payload counts through its pointer, for the suite that hydrates it.
  const payload = "assets/canonical/poly-haven.broken-wall-diff-2k-jpg/broken_wall_diff_2k.jpg";
  const withPayload = inputsOf(blenderPlan("all"), edited(payload));
  expect(withPayload["settlement-facades"]).not.toBe(all["settlement-facades"]!);
  expect(withPayload.gravestones).toBe(all.gravestones!);
});

test("every file that picks a Blender job is part of that job's inputs, so a skipped job could not have been picked", () => {
  const covered = new Map<string, Set<string>>();
  let picked = 0;
  for (const file of BLOBS().keys()) {
    const jobs = blenderPlan([file], undefined, SOURCES());
    if (jobs.length > 0) picked += 1;
    for (const job of jobs) {
      const key = `${job.suite}\n${job.tests}`;
      if (!covered.has(key)) covered.set(key, new Set(inputFiles(job, undefined, BLOBS(), SOURCES())));
      if (!covered.get(key)!.has(file)) throw new Error(`${file} picks ${job.tests} but is not in that job's inputs`);
    }
  }
  expect(picked).toBeGreaterThan(100);
}, 120_000);

test("the planner hands every Blender job its inputs digest, and validate.yml skips and records on it", () => {
  const plan = classify(["adapters/blender/corn.py"]);
  const [job] = JSON.parse(plan.blender).include as BlenderJob[];
  expect(job!.inputs).toBe(inputsOf(blenderPlan(["adapters/blender/corn.py"], undefined, SOURCES())).recipes!);

  // A Windows checkout has CRLF line ends.
  const workflow = readFileSync(".github/workflows/validate.yml", "utf8").replaceAll("\r\n", "\n");
  const blender = workflow.slice(workflow.indexOf("\n  blender-script:"), workflow.indexOf("\n  canonical-storage:"));
  expect(blender).toContain("extra: ${{ matrix.inputs }}");
  expect(workflow).toContain("  actions: read\n");
  // Every step after the lookup is skipped on a hit, and a skipped job stores no new marker.
  const steps = blender.split(/\n      - /).slice(1);
  const lookup = steps.findIndex((step) => step.includes("id: passed"));
  expect(lookup).toBe(1);
  for (const step of steps.slice(lookup + 1)) {
    expect(step, step.split("\n")[0]).toContain("if: steps.passed.outputs.hit != 'true'");
  }
  expect(steps.at(-1)).toContain("mode: record");
});

test("a release build's inputs digest follows its own sources and its job's steps, and validate.yml skips and records on it", () => {
  const traps = planEntry(rollingRelease("spike-traps"));
  const digest = (tracked = BLOBS()) => withReleaseInputs([traps], undefined, tracked, SOURCES())[0]!.inputs!;
  const before = digest();
  expect(before).toMatch(/^[0-9a-f]{64}$/);
  for (const file of [
    "releases/spike-traps.json", rollingRelease("spike-traps").script, "package.json", "bun.lock", "adapters/blender/release.json", ".github/workflows/validate.yml",
    ".github/actions/build-release/action.yml", "scripts/publish-release.ts", "scripts/check-game-loaders.ts", "scripts/game-loaders/web-check.ts",
    "consumers/mmorpg-native/Cargo.lock", "scripts/install-ffmpeg.ts",
  ]) expect(digest(edited(file)), file).not.toBe(before);
  // Another release, a test and a document change nothing in this build.
  for (const file of ["releases/gravestones.json", "test/blender/settlement-facades/suite.json", "docs/cache.md", "adapters/blender/corn.py"]) expect(digest(edited(file)), file).toBe(before);

  // Every file that could pick a release is in its digest, so a skipped build could not have been picked by a new change.
  for (const name of ["spike-traps", "stunt-track-kit", "gravestones", "shooter-sounds"]) {
    const release = rollingRelease(name);
    const covered = new Set(releaseInputFiles(planEntry(release), undefined, BLOBS(), SOURCES()));
    const own = releaseSources(release);
    const missing = [...BLOBS().keys()].filter((file) => own.some((source) => file === source || file.startsWith(`${source}/`)) && !covered.has(file));
    expect(missing, name).toEqual([]);
  }

  // The planner's output carries the digest; the job looks before it builds and records only as its last step.
  const [planned] = JSON.parse(classify(["releases/spike-traps.json"]).releases) as { release: string; inputs: string }[];
  expect(planned).toMatchObject({ release: "spike-traps", inputs: before });
  const workflow = readFileSync(".github/workflows/validate.yml", "utf8").replaceAll("\r\n", "\n");
  const steps = workflow.slice(workflow.indexOf("\n  release-consumer:"), workflow.indexOf("\n  blender-script:")).split(/\n      - /).slice(1);
  const lookup = steps.findIndex((step) => step.includes("id: passed"));
  expect(steps[lookup]).toContain("extra: ${{ matrix.inputs }} ${{ steps.live.outputs.digest }}");
  expect(steps.slice(0, lookup).some((step) => step.includes("build-release"))).toBe(false);
  // Without always() a step does not run after a failed one, so a failed build records nothing.
  for (const step of steps.slice(lookup + 1)) expect(step, step.split("\n")[0]).toContain("if: steps.passed.outputs.hit != 'true'\n");
  expect(steps.at(-1)).toContain("mode: record");
});

test("the planning job leaves out the Blender jobs that already passed, under the key each job uses itself", () => {
  const workflow = readFileSync(".github/workflows/validate.yml", "utf8").replaceAll("\r\n", "\n");
  const impact = workflow.slice(workflow.indexOf("\n  impact:"), workflow.indexOf("\n  validate:"));
  const blender = workflow.slice(workflow.indexOf("\n  blender-script:"), workflow.indexOf("\n  canonical-storage:"));
  const steps = impact.split(/\n      - /).slice(1);
  const filter = steps.find((step) => step.includes("mode: filter"))!;
  expect(filter).toContain("matrix: ${{ steps.detect.outputs.blender }}");
  // The filter's `check` and the entry's name spell the job's own check, and both read the entry's `inputs`.
  expect(filter).toContain("check: blender-script-\n");
  expect(blender).toContain("check: blender-script-${{ matrix.name }}");
  // The key carries the runner, so the planning job and the Blender job have to run on the same label.
  const runsOn = (job: string) => /\n    runs-on: (.+)\n/.exec(job)![1];
  expect(runsOn(impact)).toBe(runsOn(blender));
  // A scheduled or requested full run leaves nothing out.
  expect(filter).toContain("enabled: ${{ github.event_name == 'pull_request' || github.event_name == 'push' }}");
  // An unfiltered plan is the fallback; an emptied matrix starts no job, and merge-ready accepts that.
  expect(impact).toContain("blender: ${{ steps.passed.outputs.matrix || steps.detect.outputs.blender }}");
  expect(impact).toContain("blender-enabled: ${{ steps.detect.outputs.blender-enabled == 'true' && steps.passed.outputs.remaining != '0' }}");
  expect(impact).toContain("allow-skipped: ${{ steps.left.outputs.allow-skipped || steps.detect.outputs.allow-skipped }}");
  expect(steps.find((step) => step.includes("id: left"))).toContain("if: steps.passed.outputs.remaining == '0'");
  // One version of the action plans, looks and records.
  expect(new Set(workflow.match(/passed-before@[0-9a-f]{40}/g)).size).toBe(1);
});

test("the macOS and Windows check jobs key on the files that pick those platforms, the Linux one on every file", () => {
  const [linux, mac, windows] = checkJobs(ALL_OS, undefined, BLOBS());
  expect(new Set([linux!.inputs, mac!.inputs, windows!.inputs]).size).toBe(3);
  const changed = (file: string) => {
    const [a, b, c] = checkJobs(ALL_OS, undefined, edited(file));
    return [a!.inputs !== linux!.inputs, b!.inputs !== mac!.inputs, c!.inputs !== windows!.inputs];
  };
  // The package's own code and tests, the runtime and validation itself run everywhere.
  for (const file of ["src/entry.ts", "test/ci-impact.test.ts", "package.json", ".github/workflows/validate.yml"]) {
    expect(osPlan([file]), file).toEqual(ALL_OS);
    expect(changed(file), file).toEqual([true, true, true]);
  }
  // A kit, a document, the gallery, the catalog and a release run on Linux only, so a merge of one of those in
  // between leaves the other two platforms' passes standing.
  for (const file of ["adapters/blender/corn.py", "docs/geometry-nodes.md", "src/browser/animation-viewer.ts", "catalog/storage.json", "releases/spike-traps.json", "test/blender/gravestones/suite.json"]) {
    expect(osPlan([file]), file).toEqual(["ubuntu-latest"]);
    expect(changed(file), file).toEqual([true, false, false]);
  }
  expect(ciPlan(["src/entry.ts"]).os).toEqual(ALL_OS);
  expect(ciPlan(["adapters/blender/corn.py"]).os).toEqual(["ubuntu-latest"]);

  // The planner's output carries the digests, and the workflow keys the check jobs on them.
  const plan = classify(["adapters/blender/corn.py"]);
  expect(JSON.parse(plan.check).include).toEqual([linux!]);
  const workflow = readFileSync(".github/workflows/validate.yml", "utf8").replaceAll("\r\n", "\n");
  const validate = workflow.slice(workflow.indexOf("\n  validate:"), workflow.indexOf("\n  selected-bundle-consumer:"));
  expect(validate).toContain("matrix: ${{ fromJSON(needs.impact.outputs.check) }}");
  expect(validate).toContain("extra: ${{ matrix.inputs }}");
});

const STORAGE = "catalog/storage.json";
const SOURCES_FILE = "catalog/sources.json";
/** The catalog as it is, and as it was before the source `id` was added. */
const beforeAdding = (id: string) => {
  const now = readCatalog();
  const storage = JSON.parse(now[STORAGE]!);
  const sourcesFile = JSON.parse(now[SOURCES_FILE]!);
  expect(sourcesFile.sources.some((source: { id: string }) => source.id === id), id).toBe(true);
  return {
    now,
    before: {
      [STORAGE]: JSON.stringify({ ...storage, entries: storage.entries.filter((entry: { sourceId: string }) => entry.sourceId !== id) }),
      [SOURCES_FILE]: JSON.stringify({ ...sourcesFile, sources: sourcesFile.sources.filter((source: { id: string }) => source.id !== id) }),
    },
  };
};
const scopedPlan = (before: CatalogTexts, now: CatalogTexts) => {
  const scoped = new Map<string, string[]>();
  for (const file of [STORAGE, SOURCES_FILE]) {
    const paths = catalogChange(file, before, now);
    if (paths) scoped.set(file, paths);
  }
  return { scoped, jobs: blenderPlan([STORAGE, SOURCES_FILE], undefined, SOURCES(), scoped) };
};

test("a catalog change picks the suites that use the changed entries, not every suite that reads the catalog (#1340)", () => {
  // Without the old manifests the change counts as a whole, as before.
  expect(blenderPlan([STORAGE, SOURCES_FILE], undefined, SOURCES()).length).toBeGreaterThan(15);

  // A new sound, which no Blender suite hydrates: no suite.
  const sound = beforeAdding("kenney.impact-sounds.footstep-concrete-000-ogg");
  const added = scopedPlan(sound.before, sound.now);
  expect(added.scoped.get(STORAGE)).toEqual(["assets/canonical/kenney.impact-sounds.footstep-concrete-000-ogg/footstep_concrete_000.ogg"]);
  expect(added.scoped.get(SOURCES_FILE)).toEqual(added.scoped.get(STORAGE)!);
  expect(added.jobs).toEqual([]);

  // The mossy scan: the gravestones suite, whole, and only the suites that use that scan.
  const scan = beforeAdding("poly-haven.mossy-rock-diff-2k-jpg");
  const picked = scopedPlan(scan.before, scan.now).jobs;
  expect(picked.find(({ suite }) => suite === "gravestones")?.tests).toBe("test/blender/gravestones/");
  expect(picked.length).toBeLessThan(20);
  expect(picked.map(({ suite }) => suite)).not.toContain("settlement-facades");

  // What cannot be told entry by entry counts as a whole: a change outside the entries, a source that stores no
  // payload, a manifest that does not parse, and any other file.
  const now = readCatalog();
  const reversioned = { ...now, [STORAGE]: JSON.stringify({ ...JSON.parse(now[STORAGE]!), schemaVersion: 99 }) };
  expect(catalogChange(STORAGE, reversioned, now)).toBeUndefined();
  const pack = JSON.parse(now[SOURCES_FILE]!);
  const withoutPack = { ...now, [SOURCES_FILE]: JSON.stringify({ ...pack, sources: pack.sources.filter((source: { id: string }) => source.id !== "kenney.boardgame-pack-v1") }) };
  expect(catalogChange(SOURCES_FILE, withoutPack, now)).toBeUndefined();
  expect(catalogChange(STORAGE, { ...now, [STORAGE]: "{" }, now)).toBeUndefined();
  expect(catalogChange(STORAGE, {}, now)).toBeUndefined();
  expect(catalogChange("catalog/providers.json", now, now)).toBeUndefined();
  // The same text on both sides is no change at all.
  expect(catalogChange(STORAGE, now, now)).toEqual([]);
});

test("a job's inputs digest follows the catalog entries it can use, so whatever a catalog change picks cannot skip", () => {
  const all = blenderPlan("all");
  const digests = (catalog: CatalogTexts) =>
    Object.fromEntries(withInputs(all, undefined, BLOBS(), SOURCES(), catalog).map(({ name, inputs }) => [name, inputs!]));
  const now = readCatalog();
  const current = digests(now);
  const moved = (before: CatalogTexts) => {
    const earlier = digests(before);
    return Object.keys(current).filter((name) => earlier[name] !== current[name]);
  };

  // The new sound changes no Blender job's digest; the mossy scan changes the gravestones job's and leaves the façades alone.
  expect(moved(beforeAdding("kenney.impact-sounds.footstep-concrete-000-ogg").before)).toEqual([]);
  const scan = moved(beforeAdding("poly-haven.mossy-rock-diff-2k-jpg").before);
  expect(scan).toContain("gravestones");
  expect(scan).not.toContain("settlement-facades");

  // Every tenth stored source in turn: each suite the plan picks for it has a changed digest.
  const ids = (JSON.parse(now[STORAGE]!).entries as { sourceId: string }[]).map(({ sourceId }) => sourceId).filter((_, index) => index % 10 === 0);
  let picked = 0;
  for (const id of ids) {
    const { before } = beforeAdding(id);
    const changed = new Set(moved(before));
    for (const { name } of scopedPlan(before, now).jobs) {
      picked += 1;
      if (!changed.has(name)) throw new Error(`adding ${id} picks the ${name} job but leaves its digest alone`);
    }
  }
  expect(picked).toBeGreaterThan(5);

  // A change the plan cannot scope reaches every job that reads the manifest.
  const reversioned = moved({ ...now, [STORAGE]: JSON.stringify({ ...JSON.parse(now[STORAGE]!), schemaVersion: 99 }) });
  expect(reversioned.length).toBeGreaterThan(15);
  const withoutPack = JSON.parse(now[SOURCES_FILE]!);
  withoutPack.sources = withoutPack.sources.filter((source: { id: string }) => source.id !== "kenney.boardgame-pack-v1");
  expect(moved({ ...now, [SOURCES_FILE]: JSON.stringify(withoutPack) }).length).toBeGreaterThan(15);
}, 120_000);

test("a push that adds one catalog entry plans from the entry, and from the whole manifest when the old one is unreadable", () => {
  const { now, before } = beforeAdding("kenney.impact-sounds.footstep-concrete-000-ogg");
  const pushed = (old: CatalogTexts) => {
    const repo = mkdtempSync(join(tmpdir(), "asset-ci-catalog-"));
    try {
      const git = (...args: string[]) => {
        const result = spawnSync("git", ["-c", "user.name=ci", "-c", "user.email=ci@example.invalid", "-c", "core.autocrlf=false", ...args], { cwd: repo, encoding: "utf8" });
        expect(result.status, result.stderr).toBe(0);
        return result.stdout.trim();
      };
      const write = (texts: CatalogTexts) => {
        for (const file of [STORAGE, SOURCES_FILE]) writeFileSync(join(repo, file), texts[file]!);
      };
      git("init", "-q");
      mkdirSync(join(repo, "catalog"));
      write(old);
      git("add", ".");
      git("commit", "-qm", "before");
      const parent = git("rev-parse", "HEAD");
      write(now);
      git("commit", "-qam", "after");
      const plan = classify([], { GITHUB_EVENT_NAME: "push", BEFORE: parent, GITHUB_SHA: git("rev-parse", "HEAD") }, repo);
      return (JSON.parse(plan.blender).include as BlenderJob[]).length;
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  };
  expect(pushed(before)).toBe(0);
  expect(pushed({ [STORAGE]: "not a manifest", [SOURCES_FILE]: before[SOURCES_FILE] })).toBeGreaterThan(15);
});

test("a change of package.json's exports alone counts as the files they name (#1453)", () => {
  const manifest = (exports: object, rest = {}) => JSON.stringify({ name: "asset-tooling", exports, ...rest });
  const before = manifest({ "./a": "./src/a.ts" }), changed = ["package.json", "docs/a.md"];
  expect(namedByExports(changed, before, manifest({ "./a": "./src/a.ts", "./b": "./src/b.ts" }))).toEqual(["docs/a.md", "src/b.ts"]);
  expect(namedByExports(changed, before, manifest({ "./a": "./src/c.ts" }))).toEqual(["docs/a.md", "src/a.ts", "src/c.ts"]);
  // Any other edit, or an old manifest that could not be read, stays a change of the whole manifest.
  expect(namedByExports(changed, before, manifest({ "./b": "./src/b.ts" }, { version: "2.0.0" }))).toEqual(changed);
  expect(namedByExports(changed, undefined, before)).toEqual(changed);
});

test("a change of one of the Boulder's or the Tree's measuring scripts runs that comparison (#1347)", () => {
  const picks = (file: string) => blenderPlan([file]).flatMap((job) => job.tests.split(" "));
  for (const script of ["boulder_measure.py", "boulder_oracle.py"]) expect(picks(`test/blender/oracles/${script}`).join()).toContain("oracles/boulder.test.ts");
  for (const script of ["tree_limbs_oracle.py", "tree_bark_oracle.py"]) expect(picks(`test/blender/oracles/${script}`).join()).toContain("oracles/tree.test.ts");
});
