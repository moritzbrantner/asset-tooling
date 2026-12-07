import { describe, expect, test } from "bun:test";
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { readArtifacts, type Consumer } from "../scripts/prepare-release.ts";
import { KIT_BUDGETS } from "../scripts/report-kit-costs.ts";
import {
  MANUAL_RELEASES, ROLLING_RELEASES, UPLOAD_BACKOFF_MS, UPLOAD_BATCH, blockingConsumers, changedReleaseFiles, missingOrDifferent, pinnedVersion, plan, planEntry,
  releaseFiles, releaseSources, retryableGhError, rollingRelease, staleReleaseFiles, staleVersions, touches, uploadBatches, versionOf, type FetchFile,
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
