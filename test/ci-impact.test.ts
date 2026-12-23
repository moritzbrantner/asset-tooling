import { expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { BLENDER_SUITES, blenderPlan, blenderSources, blenderSuites, ciPlan, inputFiles, trackedBlobs, withInputs, WORLD_SOURCES, type BlenderJob } from "../scripts/ci-plan.ts";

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
const blenderTests = (changed: string[]) => Object.fromEntries(ciPlan(changed).blender.map(({ suite, tests }) => [suite, tests.split(" ")]));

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
    expect(plan.blender.map(({ suite, tests }) => [suite, tests])).toEqual(
      BLENDER_SUITES.map(({ suite }) => [suite, `test/blender/${suite}/`]),
    );
    expect(plan["canonical-storage"] && plan["selected-bundle-consumer"] && plan.stability).toBe(true);
  }
});

test("a Blender recipe runs only the tests that load it, on Linux", () => {
  expect(blenderTests(["adapters/blender/corn.py"])).toEqual({ recipes: ["test/blender/recipes/corn-recipes.test.ts"] });
  expect(blenderTests(["adapters/blender/outpost.py"])["outpost-kit"]).toEqual(["test/blender/outpost-kit/"]);
  expect(blenderTests(["adapters/blender/outpost.py"]).fortress).toBeUndefined();
  const plan = ciPlan(["adapters/blender/corn.py"]);
  expect(plan.os).toEqual(["ubuntu-latest"]);
  expect(plan.stability || plan["selected-bundle-consumer"]).toBe(false);
});

test("a helper a recipe loads at runtime selects every kit that loads it", () => {
  expect(blenderTests(["adapters/blender/kit_common.py"]).kits).toEqual(expect.arrayContaining([
    "test/blender/kits/crypt-kit.test.ts",
  ]));
  expect(blenderTests(["adapters/blender/kit_common.py"])["shrine-kit"]).toBeDefined();
  expect(blenderTests(["adapters/blender/kit_common.py"])["outpost-kit"]).toBeDefined();
});

test("a module in a directory a test names selects that test, not every suite", () => {
  // src/geometry-nodes.ts names the Geometry Nodes library directory and lists its family modules at runtime.
  for (const file of ["adapters/blender/geometry_nodes/starter.py", "adapters/blender/geometry_nodes/core.py"]) {
    expect(blenderTests([file]).recipes).toEqual(expect.arrayContaining(["test/blender/recipes/geometry-nodes.test.ts"]));
    expect(blenderTests([file]).crag).toBeUndefined();
  }
});

test("a Blender adapter no test reaches, or the Blender runtime, runs every suite", () => {
  for (const file of ["adapters/blender/script_runner.py", "adapters/blender/release.json"]) {
    expect(Object.keys(blenderTests([file]))).toEqual(BLENDER_SUITES.map(({ suite }) => suite));
  }
});

test("a suite's canonical payload runs that whole suite", () => {
  expect(blenderTests(["assets/canonical/poly-haven.broken-wall-x/a.png"]).fortress).toEqual(["test/blender/fortress/"]);
});

test("every Blender suite directory has its own suite.json", () => {
  const dirs = readdirSync("test/blender", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  expect(BLENDER_SUITES.map(({ suite }) => suite)).toEqual(dirs);
  expect(BLENDER_SUITES.find(({ suite }) => suite === "fortress")).toMatchObject({ timeout: 60, ktx: true });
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
    expect.objectContaining({ suite: "oracles", worldSources: "infinigen", tests: "test/blender/oracles/terrain.test.ts" }),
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
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("one kit's own data runs only that kit's tests (#574)", () => {
  // A suite's suite.json runs that whole suite and no other.
  expect(blenderTests(["test/blender/moss/suite.json"])).toEqual({ moss: ["test/blender/moss/"] });
  // A release file (its runner needs and cost budget) runs the tests that build that release.
  expect(blenderTests(["releases/ivy.json"])).toEqual({ kits: ["test/blender/kits/ivy.test.ts"] });
  expect(blenderTests(["releases/river-stones.json"])).toEqual({ "river-stones": ["test/blender/river-stones/"] });
  const plan = ciPlan(["releases/ivy.json", "test/blender/moss/suite.json"]);
  expect(plan.os).toEqual(["ubuntu-latest"]);
  expect(plan["canonical-storage"] || plan["selected-bundle-consumer"] || plan.stability || plan.pages).toBe(false);
});

test("a pull request builds and loads the releases whose own sources it changed (#691)", () => {
  expect(ciPlan(["releases/ivy.json"]).releases.map(({ release }) => release)).toEqual(["ivy"]);
  // The files every release shares are left to the publish job's check; so are full runs.
  expect(ciPlan(["bun.lock"]).releases).toEqual([]);
  expect(ciPlan(["scripts/pack-asset-bundle.ts"]).releases).toEqual([]);
  expect(ciPlan("all").releases).toEqual([]);
  expect(ciPlan(["docs/architecture.md"]).releases).toEqual([]);
});

test("a release file the tree no longer holds counts as a change to the release loader", () => {
  expect(blenderTests(["releases/retired-kit.json"])).toEqual(blenderTests(["scripts/release-data.ts"]));
  expect(Object.keys(blenderTests(["scripts/release-data.ts"]))).toEqual(expect.arrayContaining(["kits", "crag", "moss", "river-stones"]));
});

test("shared kit code still runs every kit it reaches", () => {
  const kitBundle = blenderTests(["src/kit-bundle.ts"]);
  expect(Object.keys(kitBundle).length).toBeGreaterThan(5);
  expect(blenderTests(["scripts/report-kit-costs.ts"]).kits).toEqual(expect.arrayContaining(["test/blender/kits/ivy.test.ts", "test/blender/kits/sandstone-kit.test.ts"]));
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
    writeFileSync(join(repo, "releases/ivy.json"), "{}\n");
    git("add", ".");
    git("commit", "-qm", "before");
    const before = git("rev-parse", "HEAD");
    writeFileSync(join(repo, "releases/ivy.json"), "{\"changed\": true}\n");
    git("commit", "-qam", "after");
    const plan = classify([], { GITHUB_EVENT_NAME: "push", BEFORE: before, GITHUB_SHA: git("rev-parse", "HEAD") }, repo);
    expect(plan.os).toEqual(["ubuntu-latest"]);
    expect(JSON.parse(plan.blender).include.map(({ tests }: { tests: string }) => tests)).toEqual(["test/blender/kits/ivy.test.ts"]);
    expect(plan.skipped).toEqual(SCOPED.filter((job) => job !== "blender-script"));
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("an unknown push parent, the schedule and a dispatch run everything but the pull-request-only jobs and release builds", () => {
  for (const event of [{ GITHUB_EVENT_NAME: "push", BEFORE: "0".repeat(40), GITHUB_SHA: "f".repeat(40) }, { GITHUB_EVENT_NAME: "schedule" }, { GITHUB_EVENT_NAME: "workflow_dispatch" }]) {
    const plan = classify([], event);
    expect(plan.os).toEqual(ALL_OS);
    expect(JSON.parse(plan.blender).include.map(({ suite }: { suite: string }) => suite)).toEqual(BLENDER_SUITES.map(({ suite }) => suite));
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
  Object.fromEntries(withInputs(jobs, undefined, tracked, SOURCES()).map(({ suite, inputs }) => [suite, inputs!]));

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
    "adapters/blender/outpost.py", "test/blender/fortress/suite.json", "test/blender/oracles/tree.test.ts", "src/browser/animation-viewer.ts",
    "releases/ivy.json", ".github/workflows/pages.yml",
  ]) {
    expect(inputsOf(corn, edited(file)).recipes, file).toBe(recipes!);
  }

  // A release's data file counts for the job that builds that release, as in the plan, and for no other.
  const ivy = blenderPlan(["releases/ivy.json"], undefined, SOURCES());
  expect(ivy.map(({ tests }) => tests)).toEqual(["test/blender/kits/ivy.test.ts"]);
  expect(inputsOf(ivy, edited("releases/ivy.json")).kits).not.toBe(inputsOf(ivy).kits!);
  expect(inputsOf(ivy, edited("releases/shooter-sounds.json")).kits).toBe(inputsOf(ivy).kits!);

  // The same suite with other tests is another job; every suite of a full run has a digest of its own.
  const all = inputsOf(blenderPlan("all"));
  expect(all.recipes).not.toBe(recipes!);
  expect(new Set(Object.values(all)).size).toBe(BLENDER_SUITES.length);

  // A canonical payload counts through its pointer, for the suite that hydrates it.
  const payload = "assets/canonical/poly-haven.broken-wall-diff-2k-jpg/broken_wall_diff_2k.jpg";
  const withPayload = inputsOf(blenderPlan("all"), edited(payload));
  expect(withPayload.fortress).not.toBe(all.fortress!);
  expect(withPayload.oracles).toBe(all.oracles!);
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
