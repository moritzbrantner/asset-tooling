// Partial regeneration (#139, docs/partial-regeneration.md): the two-component fixture and the reference material rebuild
// only what an edit changes, reuse the rest without running it, match a cold build after every step of an edit sequence,
// fail closed on corrupt objects and contradictory preservation, and survive cancellation and restart.
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { afterEach, test } from "bun:test";
import { NodeIO } from "@gltf-transform/core";
import { assetObjectPortablePath, resolveAssetObject } from "../src/asset-store.ts";
import { buildComponents, componentSeed, stagesWith, type ComponentBuild } from "../src/component-builds.ts";
import { SAPLING_FIXTURE, SAPLING_FIXTURE_EXECUTORS, buildSaplingFixture, saplingFixtureStages, type SaplingFixture } from "../src/component-fixture.ts";
import { REFERENCE_MATERIAL, REFERENCE_MATERIAL_EXECUTORS, buildReferenceMaterial, type ReferenceMaterial } from "../src/component-material.ts";

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
async function freshRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), "component-builds-"));
  roots.push(root);
  return root;
}
const edit = <T>(value: T, change: (copy: T) => void): T => { const copy = structuredClone(value); change(copy); return copy; };

/** Count executor calls per fixture component while `run` runs. */
async function counting<T>(run: () => Promise<T>): Promise<{ result: T; calls: Record<string, number> }> {
  const calls: Record<string, number> = {}, originals = { ...SAPLING_FIXTURE_EXECUTORS };
  for (const key of Object.keys(originals) as (keyof typeof originals)[]) {
    (SAPLING_FIXTURE_EXECUTORS as any)[key] = (...args: unknown[]) => { calls[key] = (calls[key] ?? 0) + 1; return (originals[key] as any)(...args); };
  }
  try { return { result: await run(), calls }; } finally { Object.assign(SAPLING_FIXTURE_EXECUTORS, originals); }
}

/**
 * A partial build in `root` must equal a cold build of the same request in a fresh store: outputs and the record.
 * `calls` counts the executors the partial build ran (the cold one's are not counted).
 */
async function partialMatchesCold(root: string, fixture: SaplingFixture, options = {}): Promise<ComponentBuild & { calls: Record<string, number> }> {
  const { result: build, calls } = await counting(() => buildSaplingFixture(root, fixture, options));
  const cold = await buildSaplingFixture(await freshRoot(), fixture);
  assert.deepEqual(build.outputs, cold.outputs, "every component matches the cold build");
  assert.deepEqual(build.record, cold.record, "the canonical record matches the cold build");
  assert.deepEqual(stagesWith(cold, "executed"), cold.stages.map((s) => s.id), "a cold build executes every component");
  return Object.assign(build, { calls });
}

const positions = async (root: string, build: ComponentBuild, node: string) => {
  const document = await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, build.outputs.assembly!)));
  const found = document.getRoot().listNodes().find((n) => n.getName() === node);
  return { position: Array.from(found!.getMesh()!.listPrimitives()[0]!.getAttribute("POSITION")!.getArray()!), extras: found!.getExtras() };
};

test("sub-seeds come from the group seed, the recipe version and the component's identity, not from order", () => {
  const base = { recipe: "sapling-fixture", version: 1, group: "foliage", seed: 11, component: "leaves.crown" };
  assert.equal(componentSeed(base), componentSeed({ ...base }));
  for (const change of [{ seed: 12 }, { version: 2 }, { component: "leaves.low" }, { group: "structure" }, { stream: "cards" }]) {
    assert.notEqual(componentSeed({ ...base, ...change }), componentSeed(base), JSON.stringify(change));
  }
  const reordered = edit(SAPLING_FIXTURE, (f) => f.clusters.reverse());
  assert.deepEqual(saplingFixtureStages(reordered).map((s) => [s.id, s.parameters]), saplingFixtureStages(SAPLING_FIXTURE).map((s) => [s.id, s.parameters]));
});

test("a palette edit rebuilds only the assembly; the stem and leaves are the same objects, never regenerated", async () => {
  const root = await freshRoot();
  const first = await buildSaplingFixture(root, SAPLING_FIXTURE);
  assert.deepEqual(first.totals, { executed: 4, reused: 0, preserved: 0, elements: first.totals.elements, bytesWritten: first.totals.bytesWritten });
  assert.equal(first.totals.elements, 6 * 6 + 12 + 6, "36 stem vertices and 18 cards generated");
  const recoloured = edit(SAPLING_FIXTURE, (f) => { f.palette.leaf = "#a8742c"; });
  const second = await partialMatchesCold(root, recoloured), calls = second.calls;
  assert.deepEqual(stagesWith(second, "executed"), ["assembly"]);
  assert.deepEqual(stagesWith(second, "reused"), ["stem", "leaves.crown", "leaves.low"]);
  assert.deepEqual(calls, { assembly: 1 }, "no stem or leaves executor ran");
  for (const id of ["stem", "leaves.crown", "leaves.low"]) assert.deepEqual(second.outputs[id], first.outputs[id]);
  assert.notEqual(second.outputs.assembly!.sha256, first.outputs.assembly!.sha256);
  assert.equal(second.totals.elements, 0, "no geometry element was generated");
  assert.equal(second.totals.bytesWritten, second.outputs.assembly!.byteLength, "only the new package was written");
});

test("a foliage reseed keeps the stem's geometry and logical ids; a stem topology edit re-places every attachment", async () => {
  const root = await freshRoot();
  const first = await buildSaplingFixture(root, SAPLING_FIXTURE);
  const reseeded = edit(SAPLING_FIXTURE, (f) => { f.seeds.foliage = 99; });
  const second = await partialMatchesCold(root, reseeded), calls = second.calls;
  assert.deepEqual(stagesWith(second, "executed"), ["leaves.crown", "leaves.low", "assembly"]);
  assert.deepEqual(calls, { leaves: 2, assembly: 1 });
  assert.deepEqual(second.outputs.stem, first.outputs.stem);
  const [stemBefore, stemAfter] = [await positions(root, first, "stem"), await positions(root, second, "stem")];
  assert.deepEqual(stemAfter, stemBefore, "the stem in the package is unchanged");
  const [crownBefore, crownAfter] = [await positions(root, first, "leaves.crown"), await positions(root, second, "leaves.crown")];
  assert.deepEqual(crownAfter.extras, crownBefore.extras, "the same card ids");
  assert.notDeepEqual(crownAfter.position, crownBefore.position, "the cards moved");

  const thicker = edit(SAPLING_FIXTURE, (f) => { f.stem.sides = 8; });
  const third = await partialMatchesCold(root, thicker);
  assert.deepEqual(stagesWith(third, "executed"), ["stem", "leaves.crown", "leaves.low", "assembly"], "attachments depend on the stem's topology");
  const stemBent = edit(SAPLING_FIXTURE, (f) => { f.stem.bend = 0.4; });
  assert.deepEqual(stagesWith(await partialMatchesCold(root, stemBent), "executed"), ["stem", "leaves.crown", "leaves.low", "assembly"], "normals and attachment positions follow the bend");
});

test("reorder, add, remove, a density edit and undo rebuild only what they change and always match the cold build", async () => {
  const root = await freshRoot();
  const first = await buildSaplingFixture(root, SAPLING_FIXTURE);
  const reordered = await partialMatchesCold(root, edit(SAPLING_FIXTURE, (f) => f.clusters.reverse()));
  assert.deepEqual(stagesWith(reordered, "executed"), [], "reordering declarations changes nothing");
  assert.deepEqual(reordered.outputs, first.outputs);
  const added = await partialMatchesCold(root, edit(SAPLING_FIXTURE, (f) => { f.clusters.push({ id: "mid", count: 5, size: 0.25, spread: 0.5 }); }));
  assert.deepEqual(stagesWith(added, "executed"), ["leaves.mid", "assembly"]);
  const removed = await partialMatchesCold(root, edit(SAPLING_FIXTURE, (f) => { f.clusters = f.clusters.filter((c) => c.id !== "low"); }));
  assert.deepEqual(stagesWith(removed, "executed"), ["assembly"]);
  const denser = await partialMatchesCold(root, edit(SAPLING_FIXTURE, (f) => { f.clusters[0]!.count = 18; }));
  assert.deepEqual(stagesWith(denser, "executed"), ["leaves.crown", "assembly"]);
  // The density contract: card k comes from (cluster seed, k), so the 12 earlier cards keep their ids and positions.
  const [before, after] = [await positions(root, first, "leaves.crown"), await positions(root, denser, "leaves.crown")];
  assert.deepEqual(after.position.slice(0, before.position.length), before.position);
  assert.deepEqual((after.extras.cards as string[]).slice(0, 12), before.extras.cards);
  const undone = await partialMatchesCold(root, SAPLING_FIXTURE);
  assert.deepEqual(stagesWith(undone, "executed"), [], "undo reuses every component");
  assert.deepEqual(undone.outputs, first.outputs);
  assert.equal(undone.totals.bytesWritten, 0);
});

test("a corrupt object fails closed; removing it lets the next build match the cold one", async () => {
  const root = await freshRoot();
  const first = await buildSaplingFixture(root, SAPLING_FIXTURE);
  const stemFile = path.join(root, assetObjectPortablePath(first.outputs.stem!));
  const bytes = await readFile(stemFile);
  bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0xff;
  await writeFile(stemFile, bytes);
  const recoloured = edit(SAPLING_FIXTURE, (f) => { f.palette.bark = "#3a3028"; });
  await assert.rejects(buildSaplingFixture(root, recoloured), /unusable|does not match|asset object/);
  await rm(stemFile);
  await rm(path.join(root, ".asset-tooling/cache"), { recursive: true });
  const rebuilt = await partialMatchesCold(root, recoloured);
  assert.deepEqual(rebuilt.outputs.stem, first.outputs.stem, "the stem regenerates to the same object");
});

test("a cancelled build keeps the finished components; the restart reuses them and matches the cold build", async () => {
  const root = await freshRoot();
  const controller = new AbortController();
  const originals = { ...SAPLING_FIXTURE_EXECUTORS };
  SAPLING_FIXTURE_EXECUTORS.leaves = async (...args: Parameters<typeof originals.leaves>) => { controller.abort(); return originals.leaves(...args); };
  try {
    await assert.rejects(buildSaplingFixture(root, SAPLING_FIXTURE, { signal: controller.signal }), (error: Error) => error.name === "AbortError");
  } finally { Object.assign(SAPLING_FIXTURE_EXECUTORS, originals); }
  const restarted = await partialMatchesCold(root, SAPLING_FIXTURE);
  assert.deepEqual(stagesWith(restarted, "reused"), ["stem"], "the stem finished before the cancel; the cancelled cluster was not recorded");
  assert.deepEqual(stagesWith(restarted, "executed"), ["leaves.crown", "leaves.low", "assembly"]);
  const again = await buildSaplingFixture(root, SAPLING_FIXTURE);
  assert.deepEqual(stagesWith(again, "executed"), [], "a second restart reuses everything");
});

test("preserving an accepted stem keeps it without running or looking it up, and refuses contradictory requests", async () => {
  const root = await freshRoot();
  const accepted = await buildSaplingFixture(root, SAPLING_FIXTURE);
  const preserve = { stem: accepted.record.components.stem! };
  await rm(path.join(root, ".asset-tooling/cache"), { recursive: true });
  const reseeded = edit(SAPLING_FIXTURE, (f) => { f.seeds.foliage = 5; });
  const kept = await partialMatchesCold(root, reseeded, { preserve }), calls = kept.calls;
  assert.deepEqual(stagesWith(kept, "preserved"), ["stem"]);
  assert.equal(calls.stem, undefined, "the stem executor never ran");
  assert.deepEqual(kept.outputs.stem, accepted.outputs.stem);

  await assert.rejects(buildSaplingFixture(root, edit(SAPLING_FIXTURE, (f) => { f.stem.sides = 7; }), { preserve }), /cannot preserve component 'stem': this build changes its parameters \(stem\)/);
  await assert.rejects(buildSaplingFixture(root, edit(SAPLING_FIXTURE, (f) => { f.seeds.structure = 8; }), { preserve }), /changes its parameters \(seed\)/);
  await assert.rejects(buildSaplingFixture(root, SAPLING_FIXTURE, { preserve: { "leaves.crown": accepted.record.components["leaves.crown"]! } }), /comes from stem, which this build would not preserve/);
  await assert.rejects(buildSaplingFixture(root, SAPLING_FIXTURE, { preserve: { trunk: preserve.stem } }), /unknown component 'trunk'/);
  const { result: refused, calls: none } = await counting(async () => {
    const elsewhere = await freshRoot();
    return buildSaplingFixture(elsewhere, SAPLING_FIXTURE, { preserve }).catch((error: Error) => error);
  });
  assert.match(String(refused), /its object does not verify/);
  assert.deepEqual(none, {}, "a refused preservation runs nothing");
  assert.throws(() => saplingFixtureStages(edit(SAPLING_FIXTURE, (f) => { f.clusters.push({ ...f.clusters[0]! }); })), /duplicate cluster 'crown'/);
});

test("preservation rejects changed input metadata even when the object bytes are identical", async () => {
  const root = await freshRoot();
  const accepted = await buildSaplingFixture(root, SAPLING_FIXTURE);
  const stages = saplingFixtureStages(SAPLING_FIXTURE);
  const stem = accepted.record.components.stem!;
  const leaves = accepted.record.components["leaves.crown"]!;
  const updatedStem = { ...stem.output, metadata: { ...stem.output.metadata, contractRevision: 2 } };
  assert.equal(updatedStem.sha256, stem.output.sha256);
  const { calls } = await counting(async () => {
    await assert.rejects(buildComponents(root, accepted.record.recipe, stages, {
      preserve: { stem: { ...stem, output: updatedStem }, "leaves.crown": leaves },
    }), /cannot preserve component 'leaves.crown':.*asset references/);

    const stage = stages.find((s) => s.id === "leaves.crown")!;
    const external = { ...stage, inputs: { stem: stem.output } };
    const kept = await buildComponents(root, accepted.record.recipe, [external], {
      preserve: { "leaves.crown": leaves },
    });
    assert.deepEqual(stagesWith(kept, "preserved"), ["leaves.crown"]);
    await assert.rejects(buildComponents(root, accepted.record.recipe, [{ ...external, inputs: { stem: updatedStem } }], {
      preserve: { "leaves.crown": leaves },
    }), /cannot preserve component 'leaves.crown':.*asset reference/);
  });
  assert.deepEqual(calls, {}, "contradictory preservation runs no executor");
});

test("the stage list must be in dependency order", async () => {
  const [stem, ...rest] = saplingFixtureStages(SAPLING_FIXTURE);
  await assert.rejects(buildComponents(await freshRoot(), "sapling-fixture", [...rest, stem!]), /not an earlier component/);
});

// ---------- the reference material ----------

const MATERIAL_CHANNELS = ["height", "normal", "color", "roughness", "occlusion", "metallic", "orm", "material"];
async function materialPartial(root: string, material: ReferenceMaterial) {
  const build = await buildReferenceMaterial(root, material);
  const cold = await buildReferenceMaterial(await freshRoot(), material);
  assert.deepEqual(build.outputs, cold.outputs);
  assert.deepEqual(build.record, cold.record);
  return build;
}

test("a palette edit on the reference material keeps the height, normal and every unaffected map", async () => {
  const root = await freshRoot();
  const first = await buildReferenceMaterial(root, REFERENCE_MATERIAL);
  assert.deepEqual(stagesWith(first, "executed"), MATERIAL_CHANNELS);
  const calls: string[] = [], originals = { ...REFERENCE_MATERIAL_EXECUTORS };
  for (const key of Object.keys(originals) as (keyof typeof originals)[]) {
    REFERENCE_MATERIAL_EXECUTORS[key] = (root, invocation) => { calls.push(key); return originals[key](root, invocation); };
  }
  try {
    const repainted = await materialPartial(root, edit(REFERENCE_MATERIAL, (m) => { m.palette.high = [190, 150, 110]; }));
    assert.deepEqual(stagesWith(repainted, "executed"), ["color", "material"]);
    assert.deepEqual(calls.slice(0, 2), ["ramp", "material"], "only the colour ramp and the bundle ran in the partial build");
    for (const id of ["height", "normal", "roughness", "occlusion", "metallic", "orm"]) assert.deepEqual(repainted.outputs[id], first.outputs[id], id);
    assert.notEqual(repainted.outputs.color!.sha256, first.outputs.color!.sha256);
    assert.notEqual(repainted.outputs.material!.sha256, first.outputs.material!.sha256);
    assert.equal(repainted.totals.elements, 64 * 64, "one map's pixels were generated");
  } finally { Object.assign(REFERENCE_MATERIAL_EXECUTORS, originals); }
  const sharper = await materialPartial(root, edit(REFERENCE_MATERIAL, (m) => { m.normalStrength = 12; }));
  assert.deepEqual(stagesWith(sharper, "executed"), ["normal", "material"], "normals follow their own input only");
  const glossier = await materialPartial(root, edit(REFERENCE_MATERIAL, (m) => { m.roughness = [200, 120]; }));
  assert.deepEqual(stagesWith(glossier, "executed"), ["roughness", "orm", "material"]);
  const reseeded = await materialPartial(root, edit(REFERENCE_MATERIAL, (m) => { m.seeds.relief = 43; }));
  assert.deepEqual(stagesWith(reseeded, "executed"), MATERIAL_CHANNELS, "a new relief changes every map");
  const undone = await materialPartial(root, REFERENCE_MATERIAL);
  assert.deepEqual(stagesWith(undone, "executed"), []);
  assert.deepEqual(undone.outputs, first.outputs);
});
