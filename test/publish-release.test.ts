import { describe, expect, test } from "bun:test";
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { sourceClosure } from "../scripts/source-closure.ts";
import { readArtifacts, type Consumer } from "../scripts/prepare-release.ts";
import { KIT_BUDGETS } from "../scripts/report-kit-costs.ts";
import {
  MANUAL_RELEASES, ROLLING_RELEASES, blockingConsumers, changedDependencyFamilies, changedReleaseFiles, pinnedVersion, plan, planEntry, releaseFiles, releaseSources, rollingRelease, staleReleaseFiles, staleVersions, touches, typecheckOnlyDependencyChange, versionOf, type FetchFile,
} from "../scripts/publish-release.ts";

const OLD = "a".repeat(64), NEW = "b".repeat(64);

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
      expect(sourceClosure(["entry.ts"], root, packages)).toEqual(["entry.ts", "nested.ts"]);
      expect(packages.has("@scope/pkg")).toBe(true);
      expect(packages.has("three")).toBe(true);
      expect(packages.has("*")).toBe(true);
      expect(packages.has("node:fs")).toBe(false);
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
      timeout: 60, java: "21.0.13+100000002.0.LTS",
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

  test("plans only the releases a change touches", () => {
    expect(plan(["adapters/blender/outpost.py"]).map((entry) => entry.release)).toEqual(["greyhaven-marshal-house", "outpost-kit", "sandstone-kit", "settlement-props"]);
    expect(plan(["adapters/blender/zoo_scenery.py"])).toEqual([{ release: "zoo-scenery", blender: true, lfs: false, processor: "", ktx: false, timeout: 60 }]);
    // The Redbrand, hair and textured hair kits read the Ranger figure from src/ranger-figure.ts, not the Ranger build, so a Ranger clip
    // does not rebuild them (#517).
    // #846: the generic bodies are the same figure build's body product, so they author the same clips.
    expect(plan(["adapters/blender/hit_clips.py"]).map((entry) => entry.release)).toEqual(["humanoid-body-female", "humanoid-body-male", "humanoid-ranger-female", "humanoid-ranger-male"]);
    expect(plan(["src/ranger-figure.ts"]).map((entry) => entry.release)).toEqual(["hair-kit", "humanoid-body-female", "humanoid-body-male", "humanoid-clothing", "humanoid-ranger-female", "humanoid-ranger-male", "redbrand-kit", "textured-hair-kit"]);
    // #846: the garment library reads the figures' sources (scripts/ranger-sources.ts), not the figure build, so a clip
    // does not rebuild it.
    expect(plan(["adapters/blender/hit_clips.py"]).map((entry) => entry.release)).not.toContain("humanoid-clothing");
    expect(plan(["docs/outpost-kit.md", "README.md", "consumers.json", ".github/workflows/publish-releases.yml"])).toEqual([]);
    expect(plan("all")).toHaveLength(ROLLING_RELEASES.length);
    // #574: each release's own data file (scripts/release-data.ts) rebuilds only that release.
    expect(plan(["releases/ivy.json"]).map((entry) => entry.release)).toEqual(["ivy"]);
    // Planning walks every release's import graph; windows-latest needs just over the 5 s default.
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
  });
});
