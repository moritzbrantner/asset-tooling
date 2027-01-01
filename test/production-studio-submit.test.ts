// #906: change detection, the submission plan and the studio decisions of the automatic Production Studio submission.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { writeAssetBundleTar } from "../src/asset-bundle-pack.js";
import { verifyProductionCandidate } from "../src/production-candidate.js";
import { cards, halfAlpha } from "./fixtures/alpha-coverage/cards.ts";
import { sha256Bytes } from "../src/hash.js";
import {
  NOT_MET,
  StudioClient,
  buildCandidate,
  candidateReference,
  changedAssets,
  checkProfiles,
  deliver,
  descriptorBoxes,
  logicalAssets,
  parseGithubRef,
  parseSubmit,
  parseSubmitCandidates,
  readProfiles,
  studioChecks,
  studioDecision,
  studioManifest,
  submissionPlan,
  submitCandidates,
  type BundleEntry,
  type StudioManifest,
} from "../scripts/production-studio-submit.ts";

const ROOT = path.resolve(import.meta.dir, "..");
const hash = (n: number) => n.toString(16).padStart(64, "0");
const entry = (key: string, variant: string, sha: number, kind = "scene"): BundleEntry => ({
  key, variant, path: `scenes/${key}/${variant}.gltf`, sha256: hash(sha), source: { kind }, resources: [{ sha256: hash(sha + 1000) }], attachments: [],
});

test("bundle entries group into logical assets with their levels", () => {
  const assets = logicalAssets({
    assets: [
      entry("tree", "lod2", 3), entry("tree", "default", 1), entry("tree", "lod1", 2),
      entry("robot", "damaged-lod1", 5), entry("robot", "damaged", 4),
      entry("body", "skin.light.lod1", 7), entry("body", "skin.light", 6),
    ],
  });
  assert.deepEqual(assets.map((asset) => [asset.id, asset.levels.map((level) => level.variant)]), [
    ["body.skin.light", ["skin.light", "skin.light.lod1"]],
    ["robot.damaged", ["damaged", "damaged-lod1"]],
    ["tree", ["default", "lod1", "lod2"]],
  ]);
  assert.throws(() => logicalAssets({ assets: [entry("a", "default", 1), entry("a", "default", 2)] }), /repeats level 0/);
});

test("only new and changed assets are submitted unless entries are selected", () => {
  const previous = { assets: [entry("kept", "default", 1), entry("changed", "default", 2), entry("gone", "default", 3), entry("lodded", "default", 4)] };
  const current = {
    assets: [
      entry("kept", "default", 1),
      entry("changed", "default", 20),
      entry("fresh", "default", 5),
      entry("lodded", "default", 4), entry("lodded", "lod1", 6),
    ],
  };
  const { changes, removed } = changedAssets(previous, current);
  assert.deepEqual(changes.map((change) => [change.asset.id, change.status, change.previous?.id ?? null]), [
    ["changed", "changed", "changed"],
    ["fresh", "new", null],
    ["lodded", "changed", "lodded"],
  ]);
  assert.deepEqual(removed, ["gone"]);
  // A changed resource alone (a texture) is a change.
  const retextured = { assets: [{ ...entry("kept", "default", 1), resources: [{ sha256: hash(99) }] }] };
  assert.deepEqual(changedAssets(previous, retextured).changes.map((change) => change.asset.id), ["kept"]);
  // The same bytes published again change nothing; a first publish makes everything new.
  assert.equal(changedAssets(current, current).changes.length, 0);
  assert.ok(changedAssets({}, current).changes.every((change) => change.status === "new"));
  // A manual dispatch selects every entry, or named ones, whether changed or not.
  assert.deepEqual(changedAssets(current, current, "*").changes.map((change) => change.status), ["selected", "selected", "selected", "selected"]);
  assert.deepEqual(changedAssets(previous, current, ["kept", "fresh"]).changes.map((change) => [change.asset.id, change.status]), [["fresh", "new"], ["kept", "selected"]]);
  assert.throws(() => changedAssets(previous, current, ["missing"]), /does not hold/);
});

test("the plan names a reason for everything it does not build", async () => {
  const profiles = await readProfiles(ROOT);
  const { changes } = changedAssets({}, { assets: [entry("prop", "default", 1), entry("sound", "default", 2, "audio"), entry("Bad", "default", 3)] });
  assert.deepEqual(submissionPlan("settlement-props", changes, profiles).map((item) => [item.id, item.action, item.action === "candidate" ? item.facets : item.reason]), [
    ["Bad", "unsupported", "'Bad' is not a valid candidate logical asset ID (/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/)"],
    ["prop", "candidate", ["static-scenery"]],
    ["sound", "unsupported", "a audio entry, not a model"],
  ]);
  assert.match((submissionPlan("combat-sounds", changes, profiles)[1] as { reason: string }).reason, /Audio/);
  assert.match((submissionPlan("not-a-release", changes, profiles)[1] as { reason: string }).reason, /no review profile in review\/production-studio\/releases.json/);
});

test("the CLI summarizes an unsupported release without unpacking its tar", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "studio-unsupported-"));
  try {
    const work = path.join(dir, "work");
    const summary = path.join(dir, "summary.md");
    await writeFile(path.join(dir, "maps-shortbread.tar"), writeAssetBundleTar([
      { path: "maps-shortbread.json", bytes: Buffer.from("{}") },
    ]));
    const result = Bun.spawnSync([
      process.execPath, "scripts/production-studio-submit.ts", "submit", "maps-shortbread",
      "--bundle", dir, "--work", work, "--summary", summary, "--dry-run",
    ], { cwd: ROOT, env: { ...process.env, PRODUCTION_STUDIO_URL: "", PRODUCTION_STUDIO_TOKEN: "" }, timeout: 10_000 });
    assert.equal(result.exitCode, 0, result.stderr.toString());
    const markdown = await readFile(summary, "utf8");
    assert.match(markdown, /Production Studio: maps-shortbread \(dry run\)/);
    assert.match(markdown, /Not submitted: Map tiles and styles/);
    await assert.rejects(readFile(path.join(work, "bundle", "maps-shortbread.json")), { code: "ENOENT" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const manifest = (artifacts: [string, number][]): StudioManifest => ({
  schema: "production-studio/candidate/1", asset: "prop", candidate: { name: "candidate.json", sha256: hash(1), bytes: 1 },
  artifacts: artifacts.map(([name, sha]) => ({ name, sha256: hash(sha), bytes: 1 })), game_revision: "x", review_config: {}, technical: [],
});

test("studio decisions: new task, revision of the asset's task, or nothing for the same bytes", () => {
  const next = manifest([["lod0.glb", 2]]);
  assert.deepEqual(studioDecision([], "prop", null, next), { kind: "new-task" });
  const tasks = [{ id: 3, asset: "prop", state: "approved", revision: 2 }, { id: 9, asset: "other", state: "pending", revision: 1 }];
  assert.deepEqual(studioDecision(tasks, "prop", manifest([["lod0.glb", 1]]), next), { kind: "revision", task: 3, basedOn: 2 });
  // The candidate manifest names the commit, so only the artifact bytes decide sameness.
  assert.deepEqual(studioDecision(tasks, "prop", { ...next, candidate: { ...next.candidate, sha256: hash(7) } }, next), { kind: "unchanged", task: 3, revision: 2 });
  // The same bytes with other technical checks (a corrected profile, #911) are a revision, so the studio shows them.
  const failing = { ...next, technical: [{ name: "sockets-present", status: "fail" as const, detail: "none declared" }] };
  const passing = { ...next, technical: [{ name: "sockets-present", status: "pass" as const }] };
  assert.deepEqual(studioDecision(tasks, "prop", failing, passing), { kind: "revision", task: 3, basedOn: 2 });
  assert.deepEqual(studioDecision(tasks, "prop", passing, passing), { kind: "unchanged", task: 3, revision: 2 });
  // A rejected task takes no revision: the asset starts a new task.
  assert.deepEqual(studioDecision([{ id: 3, asset: "prop", state: "rejected", revision: 2 }], "prop", null, next), { kind: "new-task" });
});

test("checks the bytes do not meet fail in the studio; deliberate waivers and passes pass", () => {
  const checks = studioChecks({
    technicalChecks: [
      { id: "lod-order", status: "pass", reason: null },
      { id: "material-limits", status: "waived", reason: `${NOT_MET}2 opaque materials exceed 1` },
      { id: "no-animation", status: "waived", reason: "the flag waves by design" },
    ],
    evidence: { "alpha-coverage": { summary: "Not captured: needs a capture" }, "socket-alignment": { summary: "2 socket node(s) measured" } },
  });
  assert.deepEqual(checks, [
    { name: "evidence:alpha-coverage", status: "fail", detail: "needs a capture" },
    { name: "lod-order", status: "pass" },
    { name: "material-limits", status: "fail", detail: "2 opaque materials exceed 1" },
    { name: "no-animation", status: "pass", detail: "waived: the flag waves by design" },
  ]);
});

test("the client retries server errors, not refusals, and keeps the token out of errors", async () => {
  const calls: string[] = [];
  let answers = [503, 200];
  const fake = async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method} ${url} ${(init?.headers as Record<string, string>).authorization === "Bearer secret-token"}`);
    const status = answers.shift() ?? 200;
    return new Response(status === 200 ? JSON.stringify({ tasks: [] }) : JSON.stringify({ error: "storage", message: "busy" }), { status });
  };
  const client = new StudioClient("https://studio.example/production-studio/", "secret-token", "mmorpg", fake, 3, 1);
  assert.deepEqual(await client.tasks("a/b"), []);
  assert.deepEqual(calls, [
    "GET https://studio.example/production-studio/api/projects/mmorpg/tasks?asset=a%2Fb true",
    "GET https://studio.example/production-studio/api/projects/mmorpg/tasks?asset=a%2Fb true",
  ]);
  answers = [422, 200];
  calls.length = 0;
  await assert.rejects(client.putBlob(new Uint8Array([1])), (error: Error) => /422 storage busy/.test(error.message) && !error.message.includes("secret-token"));
  assert.equal(calls.length, 1);
});

test("a bundle entry becomes a verified candidate and its studio manifest", async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), "studio-submit-"));
  try {
    const fixture = path.join(ROOT, "test/fixtures/production-candidates/static-crate");
    const bundle = path.join(work, "bundle");
    await mkdir(path.join(bundle, "scenes/crate"), { recursive: true });
    await cp(path.join(fixture, "lod0.glb"), path.join(bundle, "scenes/crate/default.glb"));
    await cp(path.join(fixture, "lod1.glb"), path.join(bundle, "scenes/crate/lod1.glb"));
    const level = (variant: string, sha: number): BundleEntry => ({ ...entry("crate", variant, sha), path: `scenes/crate/${variant}.glb` });
    const descriptor = { assets: [{ key: "crate", collisionProxies: [{ name: "Crate Body", center: [0, 0.5, 0], size: [1, 1, 1] }] }] };
    assert.deepEqual(descriptorBoxes(descriptor, "crate").map((box) => box.id), ["box-0-crate-body"]);
    const previous = { assets: [level("default", 1)] };
    const { changes } = changedAssets(previous, { assets: [level("default", 2), level("lod1", 3)] });
    const [item] = submissionPlan("settlement-props", changes, await readProfiles(ROOT));
    assert.equal(item!.action, "candidate");
    const built = await buildCandidate(item as never, {
      release: "settlement-props", bundleDir: bundle, descriptor, outDir: path.join(work, "candidates"), revision: "a".repeat(40),
      recipes: [], processors: [{ id: "@gltf-transform/core", version: "test" }],
    });
    await verifyProductionCandidate(built.dir);
    assert.deepEqual(built.manifest.lods.map((lod) => [lod.path, lod.triangles, lod.switchDistanceM]), [["lod0.glb", 48, null], ["lod1.glb", 12, 15]]);
    assert.deepEqual(built.manifest.baseline, { source: "release", id: "settlement-props:crate:default", sha256: hash(1) });
    assert.equal(built.manifest.collision.declaration, "proxies");
    const { studio, files } = await studioManifest("settlement-props", built.dir, built.manifest, changes[0]!.previous);
    assert.equal(studio.asset, "crate");
    assert.equal(studio.baseline, "settlement-props:crate:default@release");
    assert.deepEqual(studio.artifacts.map((artifact) => artifact.name), ["lod0.glb", "lod1.glb"]);
    assert.deepEqual([...files.keys()].sort(), ["candidate.json", "lod0.glb", "lod1.glb"]);
    assert.ok(studio.technical.every((check) => check.status === "pass"));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test("a creature's levels pass without sockets and carry measured pose deformation (#961)", async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), "studio-submit-"));
  try {
    const fixture = path.join(ROOT, "test/fixtures/production-candidates/skinned-limb");
    const bundle = path.join(work, "bundle");
    await mkdir(path.join(bundle, "scenes/beast"), { recursive: true });
    await cp(path.join(fixture, "lod0.glb"), path.join(bundle, "scenes/beast/default.glb"));
    await cp(path.join(fixture, "lod1.glb"), path.join(bundle, "scenes/beast/lod1.glb"));
    const level = (variant: string, sha: number): BundleEntry => ({ ...entry("beast", variant, sha), path: `scenes/beast/${variant}.glb` });
    const { changes } = changedAssets({ assets: [level("default", 1)] }, { assets: [level("default", 2), level("lod1", 3)] });
    const [item] = submissionPlan("beasts", changes, { ...(await readProfiles(ROOT)), releases: { beasts: { facets: ["creature"] } } });
    const built = await buildCandidate(item as never, {
      release: "beasts", bundleDir: bundle, descriptor: null, outDir: path.join(work, "candidates"), revision: "a".repeat(40),
      recipes: [], processors: [{ id: "@gltf-transform/core", version: "test" }],
    });
    await verifyProductionCandidate(built.dir);
    const evidence = built.manifest.evidence["pose-deformation"]!;
    assert.match(evidence.summary, /^Over 2 poses .* stays within [0-9.]+ px of LOD0/);
    const measured = JSON.parse(await readFile(path.join(built.dir, evidence.path), "utf8"));
    assert.deepEqual(measured.levels[0].poses.map((pose: { clip: string | null }) => pose.clip), [null, "bend"]);
    assert.ok(measured.levels[0].poses.every((pose: { maxM: number }) => pose.maxM > 0 && pose.maxM <= 0.05));
    const { studio } = await studioManifest("beasts", built.dir, built.manifest, changes[0]!.previous);
    assert.deepEqual(studio.technical.filter((check) => check.status !== "pass"), [], "no sockets required and the evidence is captured");
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test("a vegetation entry's levels carry measured alpha coverage, so the evidence check passes", async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), "studio-submit-"));
  try {
    const bundle = path.join(work, "bundle");
    await mkdir(path.join(bundle, "scenes/fern"), { recursive: true });
    const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
    const ktx2 = await halfAlpha();
    // LOD0's two cards, and lod1's one card grown to cover the same opaque area.
    await writeFile(path.join(bundle, "scenes/fern/default.glb"), await io.writeBinary(cards([[-1, 1], [0, 1]], ktx2)));
    await writeFile(path.join(bundle, "scenes/fern/lod1.glb"), await io.writeBinary(cards([[-1, 2]], ktx2)));
    const level = (variant: string, sha: number): BundleEntry => ({ ...entry("fern", variant, sha), path: `scenes/fern/${variant}.glb` });
    const { changes } = changedAssets({ assets: [] }, { assets: [level("default", 2), level("lod1", 3)] });
    const [item] = submissionPlan("ferns", changes, { ...(await readProfiles(ROOT)), releases: { ferns: { facets: ["static-scenery", "vegetation"] } } });
    const built = await buildCandidate(item as never, {
      release: "ferns", bundleDir: bundle, descriptor: null, outDir: path.join(work, "candidates"), revision: "a".repeat(40),
      recipes: [], processors: [{ id: "@gltf-transform/core", version: "test" }],
    });
    await verifyProductionCandidate(built.dir);
    const evidence = built.manifest.evidence["alpha-coverage"]!;
    assert.match(evidence.summary, /^alpha coverage from 3 views at 256 px: LOD0 [0-9.]+ of the frame; lod1 [0-9.]+× LOD0/);
    const measured = JSON.parse(await readFile(path.join(built.dir, evidence.path), "utf8"));
    assert.equal(measured.levels.length, 2);
    assert.ok(Math.abs(measured.levels[1].ofLod0 - 1) < 0.1, `lod1 keeps LOD0's coverage (${measured.levels[1].ofLod0})`);
    const { studio } = await studioManifest("ferns", built.dir, built.manifest, changes[0]!.previous);
    assert.equal(studio.technical.find((check) => check.name === "evidence:alpha-coverage")?.status ?? "pass", "pass");
    assert.ok(!studio.technical.some((check) => check.name.startsWith("evidence:") && check.status !== "pass"));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test("committed candidate directories are verified and submitted as they are (#907)", async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), "studio-candidates-"));
  try {
    const calls: { method: string; url: string; body?: StudioManifest }[] = [];
    const fake = async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ method, url, ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) } : {}) });
      if (method === "GET") return new Response(JSON.stringify({ tasks: [] }));
      if (method === "POST") return new Response(JSON.stringify({ task: 7, revision: 1, duplicate: false }), { status: 201 });
      return new Response("", { status: 201 });
    };
    const client = new StudioClient("https://studio.example/production-studio", "secret-token", "mmorpg", fake, 1, 1);
    const summary = path.join(work, "summary.md");
    const candidate = path.join(ROOT, "test/fixtures/production-candidates/skinned-limb/candidate.json");
    assert.equal(await submitCandidates([candidate], { dryRun: false, summary, githubRef: "moenarch-games/mmorpg#1669" }, { client, studioUrl: "https://studio.example/production-studio" }), 0);
    const post = calls.find((call) => call.method === "POST")!;
    assert.equal(post.url, "https://studio.example/production-studio/api/projects/mmorpg/tasks");
    assert.equal(post.body!.asset, "fixture.skinned-limb");
    assert.equal(post.body!.github_ref, "moenarch-games/mmorpg#1669");
    assert.equal(post.body!.baseline, "fixture.skinned-limb@previous@candidate");
    assert.equal(calls.filter((call) => call.method === "PUT").length, post.body!.artifacts.length + 1);
    assert.match(await readFile(summary, "utf8"), /\[new task 7\]\(https:\/\/studio\.example\/production-studio\/#\/mmorpg\/tasks\/7\/r\/1\)/);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test("garments are submitted with the body they are worn on as a reference model (mmorpg#1622)", async () => {
  const profiles = await readProfiles(ROOT);
  const plan = submissionPlan("humanoid-clothing", changedAssets({}, { assets: [entry("humanoid-clothing.ranger.trousers", "male", 1), entry("humanoid-clothing.ranger.trousers", "female", 3)] }).changes, profiles);
  const reference = (id: string) => { const item = plan.find((each) => each.id === id); return item?.action === "candidate" ? item.reference : undefined; };
  assert.deepEqual(reference("humanoid-clothing.ranger.trousers.male"), { asset: "humanoid.body.male", path: "review/ranger-lod-parts/humanoid.body.male/lod0.glb" });
  assert.equal(reference("humanoid-clothing.ranger.trousers.female"), undefined);
  // A committed candidate takes the reference of the release entry its baseline replaces.
  assert.equal(candidateReference({ baseline: { id: "humanoid-clothing:humanoid-clothing.ranger.trousers:male", source: "release" } }, profiles)?.asset, "humanoid.body.male");
  assert.equal(candidateReference({ baseline: { id: "humanoid-body-male:humanoid.body:male", source: "release" } }, profiles), null);
  assert.equal(candidateReference({ baseline: { id: "x", source: "candidate" } }, profiles), null);
  const bad = (reference: unknown) => () => checkProfiles({ releases: { kit: { facets: ["skinned"], reference: { male: reference } } as never } });
  assert.throws(bad({ path: "body.glb" }), /logical asset ID/);
  assert.throws(bad({ asset: "body", path: "body.gltf" }), /repository-relative \.glb/);
  assert.throws(bad({ asset: "body", path: "../body.glb" }), /repository-relative \.glb/);

  const dir = path.join(ROOT, "test/fixtures/production-candidates/skinned-limb");
  const { manifest } = await verifyProductionCandidate(dir, { repositoryRoot: ROOT });
  const plain = await studioManifest("", dir, manifest, null);
  const body = { asset: "fixture.body", path: "test/fixtures/production-candidates/static-crate/lod0.glb" };
  const { studio, files } = await studioManifest("", dir, manifest, null, body);
  const bytes = await readFile(path.join(ROOT, body.path));
  assert.deepEqual(studio.artifacts.at(-1), { name: "reference/fixture.body.glb", sha256: sha256Bytes(bytes), bytes: bytes.byteLength, media_type: "model/gltf-binary" });
  assert.equal((studio.review_config.reference as { artifact: string }).artifact, "reference/fixture.body.glb");
  assert.ok(files.has("reference/fixture.body.glb"));
  // Context only: the candidate manifest and the checks are the same as without it.
  assert.deepEqual(studio.candidate, plain.studio.candidate);
  assert.deepEqual(studio.technical, plain.studio.technical);
  assert.deepEqual(studio.artifacts.slice(0, -1), plain.studio.artifacts);
  // A reference that is one of the candidate's own files (the body's own candidate) is not added again.
  const own = await studioManifest("", dir, manifest, null, { asset: "fixture.body", path: "test/fixtures/production-candidates/skinned-limb/lod0.glb" });
  assert.deepEqual(own.studio, plain.studio);
});

test("hairstyles and beards are submitted with the body of the head they are fitted to (mmorpg#1622)", async () => {
  const profiles = await readProfiles(ROOT);
  const male = "humanoid.body.male", female = "humanoid.body.female";
  const fits: [string, string, string][] = [
    ["hair-kit", "default", male], ["hair-kit", "hair-1", male], ["hair-kit", "hair-2", male], ["hair-kit", "female", female],
    ["textured-hair-kit", "male", male], ["textured-hair-kit", "female", female],
  ];
  for (const [release, variant, body] of fits) {
    const [item] = submissionPlan(release, changedAssets({}, { assets: [entry("hair.piece", variant, 1)] }).changes, profiles);
    assert.equal(item!.action === "candidate" ? item!.reference?.asset : undefined, body, `${release} ${variant}`);
  }
  // Every reference a profile names is a file of this repository (an LFS pointer until hydrated).
  for (const profile of Object.values(profiles.releases)) {
    for (const reference of Object.values("facets" in profile ? profile.reference ?? {} : {})) {
      assert.ok((await readFile(path.join(ROOT, reference.path))).byteLength > 0, reference.path);
    }
  }
});

test("pieces that hang from a figure socket are checked by the nodes they attach by (#911)", async () => {
  const profiles = await readProfiles(ROOT);
  // Hair and facial hair hang from the head socket by their Head joint; items by their grip frame, headwear included.
  for (const [release, node] of [["hair-kit", "Head"], ["textured-hair-kit", "Head"], ["humanoid-equipment", "grip"]] as const) {
    const [item] = submissionPlan(release, changedAssets({}, { assets: [entry("piece", "default", 1)] }).changes, profiles);
    assert.deepEqual(item!.action === "candidate" && item!.attachment?.nodes, [node], release);
  }
  const bad = (attachment: unknown, facets = ["modular-equipment", "skinned"]) => () => checkProfiles({ releases: { kit: { facets, attachment } as never } });
  assert.throws(bad({ nodes: [], rule: "r" }), /distinct, non-empty node names/);
  assert.throws(bad({ nodes: ["Head", "Head"], rule: "r" }), /distinct, non-empty node names/);
  assert.throws(bad({ nodes: ["Head"] }), /needs a rule/);
  assert.throws(bad({ nodes: ["Head"], rule: "r" }, ["skinned"]), /without the modular-equipment facet/);

  const work = await mkdtemp(path.join(os.tmpdir(), "studio-attached-"));
  try {
    const fixture = path.join(ROOT, "test/fixtures/production-candidates/static-crate");
    const bundle = path.join(work, "bundle");
    await mkdir(path.join(bundle, "scenes/crate"), { recursive: true });
    await cp(path.join(fixture, "lod0.glb"), path.join(bundle, "scenes/crate/default.glb"));
    await cp(path.join(fixture, "lod1.glb"), path.join(bundle, "scenes/crate/lod1.glb"));
    const level = (variant: string, sha: number): BundleEntry => ({ ...entry("crate", variant, sha), path: `scenes/crate/${variant}.glb` });
    const { changes } = changedAssets({}, { assets: [level("default", 2), level("lod1", 3)] });
    const build = async (nodes: string[]) => {
      const kit = { facets: ["modular-equipment", "skinned"], attachment: { nodes, rule: "Hangs from the figure's test socket" } };
      const [item] = submissionPlan("kit", changes, checkProfiles({ releases: { kit } }));
      const built = await buildCandidate(item as never, {
        release: "kit", bundleDir: bundle, descriptor: null, outDir: path.join(work, nodes.join("-")), revision: "a".repeat(40),
        recipes: [], processors: [{ id: "@gltf-transform/core", version: "test" }],
      });
      await verifyProductionCandidate(built.dir);
      const { studio } = await studioManifest("kit", built.dir, built.manifest, null);
      const alignment = JSON.parse(await readFile(path.join(built.dir, "evidence/socket-alignment.json"), "utf8"));
      return { checks: new Map(studio.technical.map((check) => [check.name, check])), alignment };
    };
    // The crate's own node stands in for an attach node: present in both levels, its frame measured in each.
    const attached = await build(["crate"]);
    assert.equal(attached.checks.get("sockets-present")?.status, "pass");
    assert.equal(attached.checks.has("evidence:socket-alignment"), false);
    assert.deepEqual(attached.alignment.levels.map((entry: { nodes: { node: string }[] }) => entry.nodes.map((node) => node.node)), [["crate"], ["crate"]]);
    assert.equal(attached.alignment.attachment.rule, "Hangs from the figure's test socket");
    // A declared attach node the bytes lack still fails the check, with the level that lacks it.
    const missing = await build(["grip"]);
    assert.equal(missing.checks.get("sockets-present")?.status, "fail");
    assert.match(missing.checks.get("sockets-present")?.detail ?? "", /lod0 has no socket node 'grip'/);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test("--github-ref takes owner/repository#number on both commands (mmorpg#1669)", () => {
  assert.equal(parseSubmit(["--entries", "*", "--github-ref", "moritzbrantner/asset-tooling#947"]).githubRef, "moritzbrantner/asset-tooling#947");
  assert.equal(parseSubmit(["--github-ref", ""]).githubRef, undefined);
  assert.equal(parseSubmit([]).githubRef, undefined);
  const kit = parseSubmit(["--repository", "moenarch-games/kit-nature", "--against", "ivy-v1", "--entries", ""]);
  assert.deepEqual([kit.repository, kit.against, kit.entries], ["moenarch-games/kit-nature", "ivy-v1", "changed"]);
  const { paths, options } = parseSubmitCandidates(["a/candidate.json", "--github-ref", "moenarch-games/mmorpg#1669", "b", "--dry-run"]);
  assert.deepEqual(paths, ["a/candidate.json", "b"]);
  assert.deepEqual(options, { dryRun: true, githubRef: "moenarch-games/mmorpg#1669" });
  for (const bad of ["asset-tooling#947", "owner/repo", "owner/repo#0", "owner/repo#x", "own er/repo#1", "../repo#1", "owner/repo/x#1", "owner/repo#1;rm"]) {
    assert.throws(() => parseGithubRef(bad), /owner\/repository#number/, bad);
    assert.throws(() => parseSubmit(["--github-ref", bad]), /owner\/repository#number/, bad);
  }
  assert.throws(() => parseSubmitCandidates(["x", "--github-reff", "o/r#1"]), /unknown argument/);
});

const linkManifest = (): StudioManifest => ({
  schema: "production-studio/candidate/1", asset: "linked.asset", candidate: { name: "candidate.json", sha256: hash(1), bytes: 1 },
  artifacts: [{ name: "lod0.glb", sha256: hash(2), bytes: 2 }], game_revision: "unbound", review_config: {}, technical: [{ name: "a", status: "pass" }],
});

/** A studio holding task 4 of `linked.asset` at revision 2 with `linkManifest`'s bytes, linked to `linked`. */
function linkStudio(linked: string | undefined, options: { refuseGithubRef?: boolean; artifacts?: number } = {}) {
  const calls: { method: string; url: string; body?: any }[] = [];
  const stored = linkManifest();
  if (options.artifacts) stored.artifacts = [{ name: "lod0.glb", sha256: hash(options.artifacts), bytes: 2 }];
  const fake = async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, ...(body ? { body } : {}) });
    if (method === "GET" && url.includes("/tasks?asset=")) return new Response(JSON.stringify({ tasks: [{ id: 4, asset: "linked.asset", state: "in_review", revision: 2, ...(linked ? { github_ref: linked } : {}) }] }));
    if (method === "GET") return new Response(JSON.stringify({ revisions: [{ number: 2, manifest: stored }] }));
    if (method === "POST" && options.refuseGithubRef && JSON.stringify(body).includes("github_ref")) {
      return new Response("Failed to deserialize the JSON body into the target type: manifest: unknown field `github_ref`, expected one of `schema`", { status: 422 });
    }
    if (method === "POST") return new Response(JSON.stringify({ task: 4, revision: 3, duplicate: false }), { status: 201 });
    return new Response("{}", { status: 200 });
  };
  return { calls, client: new StudioClient("https://studio.example/ps", "secret-token", "mmorpg", fake, 1, 1) };
}

test("a no-op submission relinks the task only when its GitHub ref differs (mmorpg#1669)", async () => {
  const files = new Map([["lod0.glb", new Uint8Array([1])]]);
  const relinked = linkStudio("moritzbrantner/asset-tooling#1");
  const outcome = await deliver(relinked.client, "https://studio.example/ps", false, "linked.asset", linkManifest(), files, hash(9), "moritzbrantner/asset-tooling#947");
  assert.match(outcome.result, /^unchanged \(task 4 r2\), linked to moritzbrantner\/asset-tooling#947$/);
  const puts = relinked.calls.filter((call) => call.method === "PUT");
  assert.deepEqual(puts, [{ method: "PUT", url: "https://studio.example/ps/api/projects/mmorpg/tasks/4/github", body: { github_ref: "moritzbrantner/asset-tooling#947" } }]);

  const same = linkStudio("moritzbrantner/asset-tooling#947");
  assert.equal((await deliver(same.client, "https://studio.example/ps", false, "linked.asset", linkManifest(), files, hash(9), "moritzbrantner/asset-tooling#947")).result, "unchanged (task 4 r2)");
  const unnamed = linkStudio("moritzbrantner/asset-tooling#1");
  await deliver(unnamed.client, "https://studio.example/ps", false, "linked.asset", linkManifest(), files, hash(9));
  assert.equal([...same.calls, ...unnamed.calls].filter((call) => call.method !== "GET").length, 0);
});

test("submissions and revisions carry github_ref only when one is named, and fall back on an older studio", async () => {
  const files = new Map([["lod0.glb", new Uint8Array([1])]]);
  const revised = linkStudio(undefined, { artifacts: 3 });
  await deliver(revised.client, "https://studio.example/ps", false, "linked.asset", linkManifest(), files, hash(9), "moenarch-games/mmorpg#1669");
  const revision = revised.calls.find((call) => call.method === "POST")!;
  assert.equal(revision.url, "https://studio.example/ps/api/projects/mmorpg/tasks/4/revisions");
  assert.equal(revision.body.manifest.github_ref, "moenarch-games/mmorpg#1669");

  const plain = linkStudio(undefined, { artifacts: 3 });
  await deliver(plain.client, "https://studio.example/ps", false, "linked.asset", linkManifest(), files, hash(9));
  assert.equal("github_ref" in plain.calls.find((call) => call.method === "POST")!.body.manifest, false);

  const older = linkStudio(undefined, { artifacts: 3, refuseGithubRef: true });
  const outcome = await deliver(older.client, "https://studio.example/ps", false, "linked.asset", linkManifest(), files, hash(9), "moenarch-games/mmorpg#1669");
  const posts = older.calls.filter((call) => call.method === "POST");
  assert.equal(posts.length, 2);
  assert.equal("github_ref" in posts[1]!.body.manifest, false);
  assert.match(outcome.detail, /not linked: the studio does not take github_ref yet/);
});
