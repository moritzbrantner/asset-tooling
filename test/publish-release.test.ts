import { describe, expect, test } from "bun:test";
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { geometryNodeFamilies } from "../src/geometry-nodes.ts";
import { geometryGroupKind } from "../src/geometry-graph.ts";
import { LIMESTONE_OUTCROPS, limestoneGraph, limestoneOutcropSteps } from "../src/limestone-outcrops.ts";
import { natureRockSteps } from "../src/nature-rocks.ts";
import { worldSourceNames, worldSources } from "../src/world-sources.ts";
import { sourceClosure } from "../scripts/source-closure.ts";
import { readArtifacts, type Consumer } from "../scripts/prepare-release.ts";
import { KIT_BUDGETS } from "../scripts/report-kit-costs.ts";
import {
  FILE_LIST, FILE_LIST_SHA256, MANUAL_RELEASES, RELEASE_NODE_FAMILIES, ROLLING_RELEASES, UPLOAD_BACKOFF_MS, UPLOAD_BATCH, addFileList, blockingConsumers, changedDependencyFamilies, changedReleaseFiles, fileList, madeByWorkflow, missingOrDifferent, pinnedVersion, plan, planDependencyChanges, planEntry,
  releaseFiles, releaseSources, retryableGhError, rollingRelease, sameJsonStructure, staleReleaseFiles, staleVersions, touches, typecheckOnlyDependencyChange, uploadBatches, versionOf, type FetchFile,
} from "../scripts/publish-release.ts";

const OLD = "a".repeat(64), NEW = "b".repeat(64);

describe("paced, checked release uploads (#982)", () => {
  test("files go up in small batches, in order", () => {
    const files = Array.from({ length: 457 }, (_, i) => `f${i}`);
    const batches = uploadBatches(files);
    expect(batches.length).toBe(Math.ceil(457 / UPLOAD_BATCH));
    expect(batches.every((batch) => batch.length <= UPLOAD_BATCH)).toBe(true);
    expect(batches.flat()).toEqual(files);
  });

  test("rate limits, server errors and dropped connections are retried; other errors are not", () => {
    expect(retryableGhError("HTTP 403: You have exceeded a secondary rate limit. Please wait a few minutes before you try again.")).toBe(true);
    expect(retryableGhError("HTTP 429: Too Many Requests")).toBe(true);
    expect(retryableGhError("HTTP 502: Bad Gateway (https://uploads.github.com/...)")).toBe(true);
    expect(retryableGhError("read tcp: connection reset by peer")).toBe(true);
    expect(retryableGhError("HTTP 422: Validation Failed (already_exists)")).toBe(false);
    expect(retryableGhError("open /tmp/x.json: no such file or directory")).toBe(false);
    expect(UPLOAD_BACKOFF_MS[0]).toBeGreaterThanOrEqual(60_000);
  });

  test("the read-back names every file the release lacks or holds other bytes for", () => {
    const live = new Map<string, string | undefined>([["a.json", `sha256:${OLD}`], ["b.json", `sha256:${NEW}`], ["c.json", undefined]]);
    const built = new Map([["a.json", NEW], ["b.json", NEW], ["c.json", OLD], ["d.json", OLD]]);
    expect(missingOrDifferent(live, built)).toEqual(["a.json", "c.json", "d.json"]);
  });
});

async function build() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "publish-release-"));
  await mkdir(path.join(dir, "bundle"));
  await writeFile(path.join(dir, "kit.tar"), "tar");
  await writeFile(path.join(dir, "kit.tar.sha256"), `${NEW}  kit.tar\n`);
  await writeFile(path.join(dir, "export.ref.json"), '{"sha256":"new","byteLength":1}\n');
  await writeFile(path.join(dir, "lineage.json"), "{}\n");
  await writeFile(path.join(dir, "spark.png"), "png");
  return dir;
}

describe("publish-release", () => {
  test("release source closure includes external package families and unresolved dynamic imports", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "release-source-"));
    try {
      await writeFile(path.join(root, "package.json"), '{"name":"asset-tooling"}');
      await writeFile(path.join(root, "entry.ts"), 'import "@scope/pkg/subpath"; import "node:fs"; import "./nested.ts";');
      await writeFile(path.join(root, "nested.ts"), 'import "three"; await import(process.env.PLUGIN);');
      const packages = new Set<string>();
      const importedFrom = new Map<string, string>();
      expect(sourceClosure(["entry.ts"], root, packages, { packages: importedFrom })).toEqual(["entry.ts", "nested.ts"]);
      expect(packages.has("@scope/pkg")).toBe(true);
      expect(packages.has("three")).toBe(true);
      expect(packages.has("*")).toBe(true);
      expect(importedFrom.get("*")).toBe("nested.ts");
      expect(packages.has("node:fs")).toBe(false);
      await writeFile(path.join(root, "nested.ts"), 'await import("./" + process.env.PLUGIN);');
      const dynamicPackages = new Set<string>();
      sourceClosure(["entry.ts"], root, dynamicPackages);
      expect(dynamicPackages.has("*")).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("no release is both rolling and manual, and an unknown release name is rejected", () => {
    for (const release of ROLLING_RELEASES) expect(MANUAL_RELEASES[release.name]).toBeUndefined();
    expect(() => rollingRelease("no-such-release")).toThrow();
  });

  test("every release CI builds has its build script; the Ranger figures build in CI (#399)", () => {
    for (const release of ROLLING_RELEASES) expect(releaseSources(release)).toContain(release.script);
    expect(() => rollingRelease("greyhaven-starter")).toThrow("not built in CI");
    expect(() => rollingRelease("humanoid-ranger-male-v9")).toThrow("unknown rolling release");
    for (const figure of ["male", "female"]) {
      const release = rollingRelease(`humanoid-ranger-${figure}`);
      expect(release.args).toEqual(["--figure", figure]);
      expect(planEntry(release)).toEqual({
        release: `humanoid-ranger-${figure}`, blender: true, lfs: true, processor: "three-d-animation-retarget", ktx: true, timeout: 240,
      });
      // #517: a cost budget, so a Ranger build over it is refused like any kit.
      expect(KIT_BUDGETS[release.name]).toBeDefined();
      expect(releaseSources(release)).toEqual(expect.arrayContaining([
        "scripts/build-ranger-character.ts", "scripts/pack-downloads.ts", "adapters/blender/gait_clips.py", "adapters/blender/hit_clips.py",
        "adapters/blender/swim_clips.py", "adapters/blender/traversal_clips.py", "adapters/blender/sword_clips.py", "adapters/blender/dagger_clips.py", "adapters/blender/crossbow_clips.py", "adapters/blender/cast_clips.py", "adapters/blender/social_clips.py", "adapters/blender/chore_clips.py", "adapters/blender/post_clips.py", "adapters/blender/gather_clips.py", "adapters/blender/raid_clips.py", "adapters/blender/strike_clips.py", "adapters/blender/ready_clips.py", "adapters/blender/defend_clips.py", "adapters/blender/move_clips.py", "adapters/blender/ride_clips.py", "adapters/blender/tinker_clips.py", "src/mounts.ts", "stability/processors.json", "assets/canonical",
      ]));
    }
    expect(planEntry(rollingRelease("maps-shortbread"))).toEqual({
      release: "maps-shortbread", blender: false, lfs: false, processor: "", ktx: false,
      timeout: 60, java: "25.0.5+100000002.0.LTS",
    });
    expect(releaseSources(rollingRelease("maps-shortbread"))).toEqual(expect.arrayContaining([
      "scripts/build-maps-shortbread-release.ts", "src/maps-shortbread.ts", "src/asset-bundle-pack.ts",
    ]));
  });

  test("a release's sources follow its imports and the recipe files it names", () => {
    const settlement = releaseSources(rollingRelease("settlement-props"));
    expect(settlement).toEqual(expect.arrayContaining([
      "scripts/build-settlement-props.ts", "src/kit-bundle.ts", "adapters/blender/settlement_props.py",
      "adapters/blender/outpost.py", "adapters/blender/kit_common.py", "adapters/blender/release.json", "src/asset-bundle.ts",
    ]));
    expect(settlement).not.toContain("adapters/blender");
    expect(releaseSources(rollingRelease("greyhaven-nature"))).toEqual(expect.arrayContaining(["assets/canonical", "catalog/storage.json"]));
    expect(touches(["assets/canonical"], "assets/canonical/a/b.glb")).toBe(true);
    expect(touches(["adapters/blender/outpost.py"], "adapters/blender/outpost.pyc")).toBe(false);
  });

  test("a kit made with Geometry Nodes rebuilds for the families it uses, not for every new node", async () => {
    const library = "adapters/blender/geometry_nodes", names = (file: string) => plan([file]).map((entry) => entry.release);
    expect(names(`${library}/core.py`)).toContain("limestone-rocks");
    expect(names(`${library}/rocks.py`)).toEqual(["greyhaven-nature", "limestone-rocks"]);
    expect(names("adapters/blender/limestone-rocks.workflow.json")).toEqual(["limestone-rocks"]);
    for (const module of ["terrain", "boulders", "a_family_to_come"]) expect(names(`${library}/${module}.py`)).toEqual([]);
    // The lists are right: every library group among a kit's steps is of a family it names. A saved graph names a group by its kind.
    const nature = natureRockSteps({ shape: "boulder", seed: 1, size: [3, 3, 2], triangles: 2000, settings: {} }, [0.35, 0.1, 0.04], [60, 180, 360]);
    const graph = await limestoneGraph();
    const kits = {
      "limestone-rocks": LIMESTONE_OUTCROPS.flatMap((part) => limestoneOutcropSteps(graph, part).map(({ kind }) => kind)),
      "greyhaven-nature": Object.values(nature).map(({ group }) => geometryGroupKind(group)),
    };
    expect(Object.keys(RELEASE_NODE_FAMILIES).sort()).toEqual(Object.keys(kits).sort());
    for (const [release, steps] of Object.entries(kits)) {
      const families = (await geometryNodeFamilies()).filter((name) => {
        const groups = readFileSync(path.join(import.meta.dir, "..", library, `${name}.py`), "utf8");
        return [...groups.matchAll(/"([^"\n]+)"/g)].some(([, name]) => steps.includes(geometryGroupKind(name!)));
      });
      // An Infinigen object generator among the steps would load its sources and need the family "infinigen".
      for (const name of worldSourceNames) if (steps.includes(geometryGroupKind(name)) && (await worldSources(name)).runtime) families.push("infinigen");
      expect(families).toEqual([...RELEASE_NODE_FAMILIES[release]!]);
    }
  }, 30_000);

  test("the Infinigen pins rebuild no kit, since none runs an Infinigen generator (#1275)", () => {
    const names = (file: string) => plan([file]).map((entry) => entry.release);
    for (const file of ["adapters/blender/infinigen-requirements.txt", "adapters/blender/infinigen_mesh.py", "src/infinigen-mesh.ts"]) expect(names(file)).toEqual([]);
    // What the kits do use still rebuilds them: the world source recipe and the Modular Tree pin.
    for (const file of ["adapters/blender/world_sources.py", "adapters/blender/world-sources.json", "src/pinned-world-source.ts"]) {
      expect(names(file)).toEqual(["greyhaven-nature", "greyhaven-trees", "limestone-rocks", "village-garden", "woodland-bushes"]);
    }
    // Whoever runs any group by name still counts them.
    expect(sourceClosure(["scripts/geometry-nodes.ts"], path.resolve(import.meta.dir, ".."))).toContain("adapters/blender/infinigen-requirements.txt");
  }, 30_000);

  test("plans only the releases a change touches", () => {
    expect(plan(["adapters/blender/outpost.py"]).map((entry) => entry.release)).toEqual(["greyhaven-marshal-house", "outpost-kit", "sandstone-kit", "settlement-props"]);
    // zoo-buildings shares the scenery's colours and builders, so a change of that recipe rebuilds both.
    expect(plan(["adapters/blender/zoo_scenery.py"])).toEqual(["zoo-buildings", "zoo-scenery"].map((release) => ({ release, blender: true, lfs: false, processor: "", ktx: false, timeout: 60 })));
    // The Redbrand, hair and textured hair kits read the Ranger figure from src/ranger-figure.ts, not the Ranger build, so a Ranger clip
    // does not rebuild them (#517).
    // #846: the generic bodies are the same figure build's body product, so they author the same clips.
    expect(plan(["adapters/blender/hit_clips.py"]).map((entry) => entry.release)).toEqual(["humanoid-animations", "humanoid-body-female", "humanoid-body-male", "humanoid-ranger-female", "humanoid-ranger-male"]);
    expect(plan(["src/ranger-figure.ts"]).map((entry) => entry.release)).toEqual(["hair-kit", "humanoid-animations", "humanoid-body-female", "humanoid-body-male", "humanoid-clothing", "humanoid-ranger-female", "humanoid-ranger-male", "redbrand-kit", "textured-hair-kit"]);
    // #846: the garment library reads the figures' sources (scripts/ranger-sources.ts), not the figure build, so a clip
    // does not rebuild it.
    expect(plan(["adapters/blender/hit_clips.py"]).map((entry) => entry.release)).not.toContain("humanoid-clothing");
    expect(plan(["docs/outpost-kit.md", "README.md", "consumers.json", ".github/workflows/publish-releases.yml"])).toEqual([]);
    expect(plan("all")).toHaveLength(ROLLING_RELEASES.length);
    // #574: each release's own data file (scripts/release-data.ts) rebuilds only that release.
    expect(plan(["releases/ivy.json"]).map((entry) => entry.release)).toEqual(["ivy"]);
    // Planning walks every release's import graph; windows-latest needs just over the 5 s default.
  }, 30_000);

  test("the CLI explains the same release matrix using matched paths and fallback rules", async () => {
    const root = path.resolve(import.meta.dir, "..");
    const dir = await mkdtemp(path.join(os.tmpdir(), "release-plan-"));
    const changes = path.join(dir, "changes");
    const cli = (...args: string[]) => {
      const result = Bun.spawnSync([process.execPath, path.join(root, "scripts/publish-release.ts"), "plan", ...args], { cwd: dir });
      expect(result.stderr.toString()).toBe("");
      expect(result.exitCode).toBe(0);
      return JSON.parse(result.stdout.toString());
    };
    try {
      await writeFile(changes, "adapters/blender/monsters.py\nREADME.md\n");
      const matrix = cli("--changed", changes);
      // The sculpted wildlife (#968) takes the monsters recipe's tools as a declared input, so both releases read it.
      expect(matrix).toEqual([planEntry(rollingRelease("greyhaven-monsters")), planEntry(rollingRelease("greyhaven-wildlife"))]);
      expect(cli("--changed", changes, "--explain")).toEqual(matrix.map((entry: object) => ({
        ...entry, reasons: [expect.objectContaining({ rule: "path-literal", path: "adapters/blender/monsters.py", source: "adapters/blender/monsters.py", from: expect.any(String) })],
      })));

      await writeFile(changes, "scripts/pack-asset-bundle.ts\n");
      const shared = cli("--changed", changes, "--explain");
      expect(shared).toHaveLength(ROLLING_RELEASES.length);
      expect(shared[0].reasons).toContainEqual({ rule: "shared-source", path: "scripts/pack-asset-bundle.ts", source: "scripts/pack-asset-bundle.ts" });

      await writeFile(changes, "bun.lock\n");
      const unavailable = cli("--changed", changes, "--base", "f".repeat(40), "--explain");
      expect(unavailable).toHaveLength(ROLLING_RELEASES.length);
      expect(unavailable[0].reasons).toEqual([{ rule: "dependency-fallback", path: "bun.lock", reason: "unreadable-baseline" }]);

      await writeFile(changes, "*\n");
      const unknown = cli("--changed", changes, "--explain");
      expect(unknown).toHaveLength(ROLLING_RELEASES.length);
      expect(unknown[0].reasons).toEqual([{ rule: "unknown-change-set" }]);
      expect(cli("--release", "ivy", "--explain")).toEqual([{
        ...planEntry(rollingRelease("ivy")), reasons: [{ rule: "manual-release" }],
      }]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  test("only typecheck dependency updates can be excluded from release rebuilds", () => {
    const manifest = (types: string, runtime = "1.0.0") => JSON.stringify({
      name: "asset-tooling", dependencies: { "pbf": runtime },
      devDependencies: { "@types/node": types, meshoptimizer: "1.0.0" },
    });
    const lock = (types: string, runtime = "1.0.0", nested = "1.0.0") => JSON.stringify({
      lockfileVersion: 2, configVersion: 1,
      workspaces: { "": JSON.parse(manifest(types, runtime)) },
      packages: {
        "@types/node": ["@types/node@" + types, "", {}],
        pbf: ["pbf@" + runtime, "", {}],
        meshoptimizer: ["meshoptimizer@1.0.0", "", {}],
        "@types/three/meshoptimizer": ["meshoptimizer@" + nested, "", {}],
      },
    });
    const before = [manifest("1.0.0"), lock("1.0.0")] as const;
    expect(typecheckOnlyDependencyChange(...before, manifest("2.0.0"), lock("2.0.0"))).toBe(true);
    expect(typecheckOnlyDependencyChange(...before, manifest("2.0.0", "2.0.0"), lock("2.0.0", "2.0.0"))).toBe(false);
    expect(typecheckOnlyDependencyChange(...before, manifest("2.0.0"), lock("2.0.0", "1.0.0", "2.0.0"))).toBe(false);
    expect(typecheckOnlyDependencyChange(...before, manifest("2.0.0").replace('"meshoptimizer":"1.0.0"', '"meshoptimizer":"2.0.0"'), lock("2.0.0"))).toBe(false);
    expect(typecheckOnlyDependencyChange(...before, manifest("2.0.0"), "unreadable")).toBe(false);
    expect(typecheckOnlyDependencyChange(...before, manifest("2.0.0"), lock("2.0.0").replace('"lockfileVersion":2', '"lockfileVersion":3'))).toBe(false);
    expect(typecheckOnlyDependencyChange(...before, manifest("2.0.0").replace('"name":"asset-tooling"', '"name":"another-package"'), lock("2.0.0"))).toBe(false);
  });

  test("runtime dependency impact follows both snapshots and nested package families", () => {
    const manifest = JSON.stringify({ name: "asset-tooling", dependencies: { "direct": "1.0.0", "unrelated": "1.0.0" } });
    const lock = (nested: string, extra = {}) => JSON.stringify({
      lockfileVersion: 2, configVersion: 1, workspaces: { "": JSON.parse(manifest) },
      packages: {
        direct: ["direct@1.0.0", "", { dependencies: { middle: "^1.0.0" } }],
        middle: ["middle@1.0.0", "", { optionalDependencies: { leaf: "^1.0.0" } }],
        leaf: ["leaf@1.0.0", "", {}],
        "middle/leaf": ["leaf@" + nested, "", {}],
        unrelated: ["unrelated@1.0.0", "", {}],
        ...extra,
      },
    });
    const affected = changedDependencyFamilies(manifest, lock("1.0.0"), manifest, lock("1.1.0"));
    expect([...affected!].sort()).toEqual(["direct", "leaf", "middle"]);
    expect(changedDependencyFamilies(manifest, lock("1.0.0"), manifest, lock("1.0.0", { alias: ["foo@file:local", "", {}] }))).toBeUndefined();
    expect(changedDependencyFamilies(manifest, lock("1.0.0"), manifest.replace("asset-tooling", "other"), lock("1.0.0"))).toBeUndefined();
  });

  test("the actual release graph scopes lockfile changes to their consumers", async () => {
    const root = path.resolve(import.meta.dir, "..");
    const manifest = await readFile(path.join(root, "package.json"), "utf8");
    const lock = await readFile(path.join(root, "bun.lock"), "utf8");
    const mapLock = Bun.JSONC.parse(lock) as { packages: { pbf: unknown[] } };
    mapLock.packages.pbf[3] = "changed integrity";
    expect(planDependencyChanges(["bun.lock"], manifest, lock, manifest, JSON.stringify(mapLock), root)
      .map(({ release }) => release)).toEqual(["maps-shortbread"]);
    expect(planDependencyChanges(["bun.lock"], manifest, lock, manifest, JSON.stringify(mapLock), root, true)).toEqual([{
      ...planEntry(rollingRelease("maps-shortbread")), reasons: [
        { rule: "dependency-import", path: "bun.lock", chain: ["pbf"], scope: "release", from: "examples/maps-shortbread/build.ts" },
        { rule: "dependency-import", path: "bun.lock", chain: ["pbf", "@mapbox/vector-tile"], scope: "release", from: "examples/maps-shortbread/build.ts" },
      ],
    }]);

    const previousManifest = JSON.parse(manifest);
    previousManifest.scripts.typecheck = "bun add --no-save --dev typescript && bunx --no-install tsc --noEmit";
    expect(planDependencyChanges(["package.json"], JSON.stringify(previousManifest), lock, manifest, lock, root)).toEqual([]);
    expect(planDependencyChanges(["package.json"], JSON.stringify(previousManifest), lock, manifest, lock, root, true)).toEqual([]);

    const unsupported = planDependencyChanges(["bun.lock"], manifest, lock, manifest, "unreadable", root, true);
    expect(unsupported).toHaveLength(ROLLING_RELEASES.length);
    expect(unsupported[0]?.reasons).toEqual([{ rule: "dependency-fallback", path: "bun.lock", reason: "unclassified-dependency-diff" }]);
  }, 30_000);

  test("uploads every top-level build file with export.ref.json last", async () => {
    expect(await releaseFiles(await build())).toEqual(["kit.tar", "kit.tar.sha256", "lineage.json", "spark.png", "export.ref.json"]);
  });

  test("only live files the build did not produce are stale", () => {
    const built = ["kit.tar", "kit.tar.sha256", "export.ref.json"];
    expect(staleReleaseFiles([...built, "old.lod1.bin", "armor.gone.gltf"], built)).toEqual(["armor.gone.gltf", "old.lod1.bin"]);
    expect(staleReleaseFiles(built, built)).toEqual([]);
    expect(staleReleaseFiles([], built)).toEqual([]);
  });

  test("files beside an unchanged tar publish when their live digest differs or is missing", () => {
    const built = new Map([["kit.tar", "aa"], ["kit.clips.glb", "bb"], ["tex-1.ktx2", "cc"]]);
    const live = new Map<string, string | undefined>([["kit.tar", "sha256:aa"], ["kit.clips.glb", "sha256:00"], ["old.bin", "sha256:dd"]]);
    expect(changedReleaseFiles(live, built)).toEqual(["kit.clips.glb", "tex-1.ktx2"]);
    expect(changedReleaseFiles(new Map([["kit.tar", "sha256:aa"]]), new Map([["kit.tar", "aa"]]))).toEqual([]);
  });

  test("an unrelated recipe edit that only changes lineage.json beside an unchanged tar publishes nothing (#874)", () => {
    // marshal-house after #869: settlement_props.py's whole-file hash moved, the tar and descriptor did not.
    const built = new Map([["greyhaven.marshal-house.tar", "aa"], ["descriptor.json", "bb"], ["lineage.json", "new"]]);
    const live = new Map<string, string | undefined>([["greyhaven.marshal-house.tar", "sha256:aa"], ["descriptor.json", "sha256:bb"], ["lineage.json", "sha256:old"]]);
    expect(changedReleaseFiles(live, built)).toEqual([]);
    expect(changedReleaseFiles(new Map([...live].filter(([name]) => name !== "lineage.json")), built)).toEqual(["lineage.json"]);
    expect(changedReleaseFiles(new Map([...live, ["descriptor.json", "sha256:00"]]), built)).toEqual(["descriptor.json"]);
  });

  test("a lineage.json with other entries publishes beside an unchanged tar (#1312)", () => {
    const built = new Map([["zoo-animals.tar", "aa"], ["lineage.json", "new"]]);
    const live = new Map<string, string | undefined>([["zoo-animals.tar", "sha256:aa"], ["lineage.json", "sha256:old"]]);
    expect(changedReleaseFiles(live, built, new Set(["lineage.json"]))).toEqual(["lineage.json"]);

    const member = (sha256: string) => ({ imported: { sha256 }, provenance: { issue: null as string | null }, clips: ["idle"] });
    const byKey = { animals: { zebra: member("a") } }, byVariant = { animals: { zebra: { expressive: member("a"), juvenile: member("b") } } };
    expect(sameJsonStructure(byKey, byVariant)).toBe(false);
    expect(sameJsonStructure({ animals: { zebra: { expressive: member("a") } } }, byVariant)).toBe(false);
    expect(sameJsonStructure(byKey, { animals: { zebra: { ...member("a"), clips: ["idle", "walk"] } } })).toBe(false);
    expect(sameJsonStructure(byKey, { animals: { zebra: { ...member("b"), provenance: { issue: "#1" } } } })).toBe(true);
  });

  test("a pinned consumer blocks unless its default or re-pin branch pins the new build", async () => {
    const dir = await build();
    const artifacts = { ...(await readArtifacts(dir)), releaseFiles: await releaseFiles(dir) };
    const consumers: Consumer[] = [
      { repo: "o/live", release: "kit", pinned: false },
      { repo: "o/pinned", release: "kit", pins: [{ type: "tar-sha256", path: "pin.json", after: '"tarSha256": "' }, { type: "export-ref", path: "export.ref.json" }] },
    ];
    const files = (branches: Record<string, Record<string, string>>): FetchFile => (_repo, file, ref) => branches[ref ?? "main"]?.[file];
    const stale = { "pin.json": `{ "tarSha256": "${OLD}" }`, "export.ref.json": '{"sha256":"old","byteLength":1}' };
    const fresh = { "pin.json": `{ "tarSha256": "${NEW}" }`, "export.ref.json": '{\n  "byteLength": 1,\n  "sha256": "new"\n}\n' };
    expect(await blockingConsumers(consumers, "kit", artifacts, files({ main: stale }))).toEqual(["o/pinned"]);
    expect(await blockingConsumers(consumers, "kit", artifacts, files({ main: fresh }))).toEqual([]);
    expect(await blockingConsumers(consumers, "kit", artifacts, files({ main: stale, "agent/repin-kit": fresh }))).toEqual([]);
    expect(await blockingConsumers(consumers, "kit", artifacts, files({ main: { ...fresh, "pin.json": stale["pin.json"] } }))).toEqual(["o/pinned"]);
    expect(await blockingConsumers(consumers, "kit", artifacts, files({}))).toEqual(["o/pinned"]);
  });

  test("a consumer Renovate keeps on a version never blocks a publish", async () => {
    const dir = await build();
    const artifacts = { ...(await readArtifacts(dir)), releaseFiles: await releaseFiles(dir) };
    const consumers: Consumer[] = [{ repo: "o/renovate", release: "kit", updates: "renovate", pinFile: "kit.pin.json" }];
    expect(await blockingConsumers(consumers, "kit", artifacts, () => undefined)).toEqual([]);
  });

  test("versions are the release's own -v<N> tags", () => {
    expect(versionOf("kit", "kit-v12")).toBe(12);
    expect(versionOf("kit", "kit")).toBeUndefined();
    expect(versionOf("kit", "other-kit-v3")).toBeUndefined();
    expect(versionOf("zoo", "zoo-scenery-v3")).toBeUndefined();
    const pin = `{\n  "release": "kit",\n  "tarUrl": "https://github.com/moritzbrantner/asset-tooling/releases/download/kit-v7/kit.tar",\n  "tarSha256": "${NEW}"\n}`;
    expect(pinnedVersion("kit", pin)).toBe("kit-v7");
    expect(pinnedVersion("kit", pin.replace("kit-v7", "kit"))).toBeUndefined();
  });

  test("retention keeps the newest versions and every pinned one", () => {
    const tags = ["kit", "other-v1", ...Array.from({ length: 9 }, (_, i) => `kit-v${i + 1}`)];
    expect(staleVersions("kit", tags, ["kit-v2"])).toEqual(["kit-v1", "kit-v3", "kit-v4"]);
    expect(staleVersions("kit", tags, [], 9)).toEqual([]);
    expect(staleVersions("kit", ["kit-v10", "kit-v9"], [], 1)).toEqual(["kit-v9"]);
    expect(madeByWorkflow("Immutable build 3 of the rolling `kit` release (tar sha256 `aa`).")).toBe(true);
    expect(madeByWorkflow("v8 plus appearance variants (#116):")).toBe(false);
  });

  /** A version's assets as GitHub reports them, and an upload that adds to them and records its order. */
  function version(files: Record<string, string>) {
    const assets = new Map<string, string | undefined>(Object.entries(files).map(([name, sha256]) => [name, `sha256:${sha256}`]));
    const uploads: string[][] = [], texts = new Map<string, string>();
    const upload = async (_tag: string, dir: string, names: string[]) => {
      uploads.push(names);
      for (const name of names) {
        texts.set(name, await readFile(path.join(dir, name), "utf8"));
        assets.set(name, `sha256:${new Bun.CryptoHasher("sha256").update(texts.get(name)!).digest("hex")}`);
      }
    };
    return { assets, uploads, texts, add: () => addFileList("kit-v1", () => assets, upload) };
  }

  test("a version lists the checksum of every other file, and one changed file changes the list's own", async () => {
    const one = version({ "b.gltf": OLD, "kit.tar": NEW, "a.bin": NEW }), other = version({ "b.gltf": NEW, "kit.tar": NEW, "a.bin": NEW });
    await one.add();
    await other.add();
    expect(one.texts.get(FILE_LIST)).toBe(`${NEW}  a.bin\n${OLD}  b.gltf\n${NEW}  kit.tar\n`);
    expect(`sha256:${one.texts.get(FILE_LIST_SHA256)}`).toBe(`${one.assets.get(FILE_LIST)}  ${FILE_LIST}\n`);
    expect(other.assets.get(FILE_LIST)).not.toBe(one.assets.get(FILE_LIST));
    expect(() => fileList(new Map([["a.bin", undefined]]))).toThrow("no sha256 for a.bin");
  });

  test("the list's checksum goes up last, a finished list stays, and one cut off before it is finished", async () => {
    const kit = version({ "kit.tar": NEW });
    await kit.add();
    expect(kit.uploads).toEqual([[FILE_LIST], [FILE_LIST_SHA256]]);
    // Someone replaced a file afterwards: pins to the list must fail on that file, not follow it.
    kit.assets.set("kit.tar", `sha256:${OLD}`);
    await kit.add();
    expect(kit.uploads).toHaveLength(2);
    const cut = version({ "kit.tar": NEW, [FILE_LIST]: OLD });
    await cut.add();
    expect(cut.texts.get(FILE_LIST)).toBe(`${NEW}  kit.tar\n`);
    expect(cut.assets.has(FILE_LIST_SHA256)).toBe(true);
  });

  test("the Renovate preset reads pins of a tar and of a file list", () => {
    const [manager] = JSON.parse(readFileSync("renovate/asset-releases.json", "utf8")).customManagers;
    const base = "https://github.com/moritzbrantner/asset-tooling/releases/download";
    const shared = "https://github.com/moenarch-games/kit-nature/releases/download", packageName = "moritzbrantner/asset-tooling";
    const tar = { release: "kit", tarUrl: `${base}/kit-v7/kit.tar`, tarSha256: OLD }, files = { release: "loose-kit", filesUrl: `${base}/loose-kit-v10/${FILE_LIST}`, filesSha256: NEW };
    const read = (pins: unknown) => {
      const text = JSON.stringify(pins, null, 2);
      return (manager.matchStrings as string[]).flatMap((match) => [...text.matchAll(new RegExp(match, "g"))].map(({ groups }) => ({ ...groups })));
    };
    expect(read({ pins: [files, tar] })).toEqual([
      { depName: "kit", packageName, currentValue: "kit-v7", currentDigest: OLD }, { depName: "loose-kit", packageName, currentValue: "loose-kit-v10", currentDigest: NEW },
    ]);
    // A shared kit is a release of its own repository; other repositories are none of ours.
    expect(read([{ ...tar, tarUrl: `${shared}/kit-v7/kit.tar` }]).map((found) => found.packageName)).toEqual(["moenarch-games/kit-nature"]);
    expect(read([{ ...tar, tarUrl: `${shared.replace("kit-nature", "other")}/kit-v7/kit.tar` }])).toEqual([]);
    // Not the rolling release, whose files change, and not a file other than the list.
    expect(read([{ ...files, filesUrl: `${base}/loose-kit/${FILE_LIST}` }, { ...files, filesUrl: `${base}/loose-kit-v10/a.bin` }])).toEqual([]);
    expect(pinnedVersion("loose-kit", JSON.stringify([tar, files]))).toBe("loose-kit-v10");
  });
});
