// A preview session on a real Blender (src/geometry-preview.ts, docs/geometry-nodes.md#a-preview-session).
//
// The proof of a preview is the ordinary run: for the same request its GLB and sidecar have the ordinary run's bytes.
// That is checked on groups of two families, one fed by another group's output, over changed values and back, with a
// control that a preview which ignored a value would be caught. The rest checks what makes it a preview: it keeps the
// trees (the second request does not build), leaves no receipt and no cache entry, removes what a request created,
// builds again when the family's module is edited, lets a given-up request go without holding up the next, and hands
// another runner's group to the ordinary run.
//
// The tests run in a copy of `src` and `adapters` holding the families in FAMILIES alone, for two reasons: listing the
// whole library builds every family (223 s on 2026-12-25), and one test edits a family module, which must not happen
// to the reviewed library under the other test files. A group's digest covers the core and its own family, so the
// copy's groups are the library's.
// Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER (any Blender: the steps declare the configured version).
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { appendFile, cp, mkdtemp, readdir, readFile, rm, symlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
// The names alone come from the checkout; everything that runs is imported from the copy (see `rig`).
import { GEOMETRY_PREVIEW_FILE, GEOMETRY_PREVIEW_SCHEMA } from "../../../src/geometry-preview.ts";

type Nodes = typeof import("../../../src/geometry-nodes.ts");
type Preview = typeof import("../../../src/geometry-preview.ts");
type Request = Omit<import("../../../src/geometry-nodes.ts").GeometryNodesRequest, "schemaVersion">;
type Outputs = import("../../../src/geometry-nodes.ts").GeometryNodesRunResult["outputs"];

const ROOT = path.resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const TIMEOUT = 600_000;
/** The families the copy keeps: the starter groups (light, with geometry inputs) and Town House (2,181 nodes). */
const FAMILIES = ["starter", "buildings"];
const LIBRARY = "adapters/blender/geometry_nodes";

let rigPromise: Promise<{ work: string; tree: string; cache: string; nodes: Nodes; preview: Preview }> | undefined;
const rig = () => (rigPromise ??= (async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), "geometry-preview-test-"));
  const tree = path.join(work, "tree");
  await cp(path.join(ROOT, "src"), path.join(tree, "src"), { recursive: true });
  await cp(path.join(ROOT, "adapters"), path.join(tree, "adapters"), { recursive: true });
  // Read-only beside the copy: the packages, and the catalog a mesh operation names its sources by.
  for (const shared of ["node_modules", "catalog"]) {
    await symlink(path.join(ROOT, shared), path.join(tree, shared));
  }
  for (const file of await readdir(path.join(tree, LIBRARY))) {
    if (file.endsWith(".py") && file !== "core.py" && !FAMILIES.includes(file.slice(0, -3))) {
      await rm(path.join(tree, LIBRARY, file));
    }
  }
  const nodes = await import(path.join(tree, "src/geometry-nodes.ts")) as Nodes;
  const preview = await import(path.join(tree, "src/geometry-preview.ts")) as Preview;
  return { work, tree, cache: path.join(work, "cache"), nodes, preview };
})());

let directories = 0;
const fresh = async (label: string) => path.join((await rig()).work, `${label}-${(directories += 1)}`);

/** The ordinary run of a request, in a directory of its own. */
async function ordinary(request: Request) {
  const { nodes, cache, work } = await rig();
  return nodes.runGeometryNodeGroup({ schemaVersion: 1, ...request }, { outputDirectory: await fresh("run"), baseDirectory: work, cacheDirectory: cache });
}

async function bytes(outputs: Outputs) {
  const read: Record<string, { glb: Buffer; sidecar: Buffer }> = {};
  for (const [socket, files] of Object.entries(outputs)) {
    read[socket] = { glb: await readFile(files.glb.path), sidecar: await readFile(files.sidecar.path) };
  }
  return read;
}

/** Whether two results hold the same sockets with the same GLB and sidecar bytes. */
function same(a: Awaited<ReturnType<typeof bytes>>, b: Awaited<ReturnType<typeof bytes>>) {
  return Object.keys(a).join() === Object.keys(b).join() && Object.keys(a).every((socket) => a[socket]!.glb.equals(b[socket]!.glb) && a[socket]!.sidecar.equals(b[socket]!.sidecar));
}

const input = (outputs: Outputs, socket: string) => ({ glb: outputs[socket]!.glb.path, sidecar: outputs[socket]!.sidecar.path });

async function tree(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => path.relative(directory, path.join(entry.parentPath, entry.name))).sort();
}

test("a preview writes the ordinary run's bytes: Town House and a spiral swept into a tube, over changed values and back", { skip, timeout: TIMEOUT }, async () => {
  const { preview, cache, work } = await rig();
  const session = preview.openGeometryPreview({ cacheDirectory: cache });
  try {
    const show = async (request: Request) => session.run({ schemaVersion: 1, ...request }, { outputDirectory: await fresh("preview"), baseDirectory: work });

    // Town House (family buildings): a value changed, another one, and back to the first.
    const house = (values: Record<string, number>) => ({ group: "Town House", values });
    const narrow = await show(house({ Windows: 0.2 })), wide = await show(house({ Windows: 1, "Wide Windows": 1 })), again = await show(house({ Windows: 0.2 }));
    assert.equal(narrow.preview, true);
    assert.deepEqual([narrow.preview && narrow.built, wide.preview && wide.built, again.preview && again.built], [true, false, false], "the trees are built once and kept");
    const narrowRun = await ordinary(house({ Windows: 0.2 })), wideRun = await ordinary(house({ Windows: 1, "Wide Windows": 1 }));
    const narrowBytes = await bytes(narrow.outputs), wideBytes = await bytes(wide.outputs);
    assert.ok(same(narrowBytes, await bytes(narrowRun.outputs)), "Town House at Windows 0.2: the preview's bytes are the run's");
    assert.ok(same(wideBytes, await bytes(wideRun.outputs)), "Town House at Windows 1: the preview's bytes are the run's");
    assert.ok(same(await bytes(again.outputs), narrowBytes), "back at the first values, the first bytes");
    // The control: a preview that ignored the changed values would have written the first request's bytes again,
    // and the comparison above would have failed, because those are not the run's bytes for the changed values.
    assert.ok(!same(narrowBytes, await bytes(wideRun.outputs)), "the comparison tells one value's house from another's");
    assert.equal(narrow.cacheKey, narrowRun.cacheKey, "a preview names the ordinary run's cache key");
    assert.notEqual(wide.cacheKey, narrow.cacheKey);
    assert.deepEqual(wide.outputs.Mesh!.summary, wideRun.outputs.Mesh!.summary);
    assert.ok(wide.outputs.Mesh!.summary.mesh!.triangles > narrow.outputs.Mesh!.summary.mesh!.triangles, "more windows, more triangles");

    // Spiral into Curve to Mesh (family starter): the tube reads the spiral's files, the preview's from the preview.
    const spiral = { group: "Spiral", values: { Turns: 3, Height: 2 } };
    const spiralShown = await show(spiral), spiralRun = await ordinary(spiral);
    assert.ok(same(await bytes(spiralShown.outputs), await bytes(spiralRun.outputs)), "Spiral: the preview's bytes are the run's");
    const tube = (curve: Outputs, values: Record<string, number | boolean>) => ({ group: "Curve to Mesh", values, geometry: { Curve: input(curve, "Curve") } });
    const thin = await show(tube(spiralShown.outputs, { Radius: 0.05, Resolution: 6 }));
    const thick = await show(tube(spiralShown.outputs, { Radius: 0.3, Resolution: 12, "Fill Caps": true }));
    const thinRun = await ordinary(tube(spiralRun.outputs, { Radius: 0.05, Resolution: 6 }));
    const thickRun = await ordinary(tube(spiralRun.outputs, { Radius: 0.3, Resolution: 12, "Fill Caps": true }));
    assert.ok(same(await bytes(thin.outputs), await bytes(thinRun.outputs)), "Curve to Mesh, thin: the preview's bytes are the run's");
    assert.ok(same(await bytes(thick.outputs), await bytes(thickRun.outputs)), "Curve to Mesh, thick: the preview's bytes are the run's");
    assert.ok(!same(await bytes(thin.outputs), await bytes(thickRun.outputs)), "the comparison tells one tube from another");
    assert.equal(thin.cacheKey, thinRun.cacheKey, "the same input files and values, the same key");

    const status = session.status();
    assert.deepEqual(status.families.map((family) => family.family).sort(), ["buildings", "starter"], "one Blender per family");
    assert.equal(status.built, 2);
    assert.equal(status.ordinary, 0);
  } finally {
    await session.close();
  }
});

test("a preview is disposable: it says so, writes no receipt and adds no generation-cache entry", { skip, timeout: TIMEOUT }, async () => {
  const { preview, nodes, cache } = await rig();
  await nodes.listGeometryNodeGroups({ cacheDirectory: cache });
  const session = preview.openGeometryPreview({ cacheDirectory: cache });
  try {
    const cached = (await tree(cache)).filter((file) => !file.startsWith("geometry-preview/"));
    const out = await fresh("preview");
    const result = await session.run({ schemaVersion: 1, group: "Spiral", values: { Turns: 1.5 } }, { outputDirectory: out });
    assert.equal(result.preview, true);
    assert.deepEqual(await tree(out), ["curve.geometry.json", "curve.glb", "geometry-nodes.preview.json"]);
    const marker = JSON.parse(await readFile(path.join(out, GEOMETRY_PREVIEW_FILE), "utf8"));
    assert.equal(marker.schema, GEOMETRY_PREVIEW_SCHEMA);
    assert.equal(marker.preview, true);
    assert.equal(marker.outputs.Curve.glb.sha256, result.outputs.Curve!.glb.sha256);
    assert.deepEqual((await tree(cache)).filter((file) => !file.startsWith("geometry-preview/")), cached, "the generation cache holds what it held");

    // The checks of a run, before Blender, writing nothing.
    const refused = await fresh("preview");
    await assert.rejects(session.run({ schemaVersion: 1, group: "Curve to Mesh", values: { Radius: 1000 } }, { outputDirectory: refused }), /Curve to Mesh: input 'Radius' is 1000, outside 0\.001\.\.100/);
    const tube = await session.run({ schemaVersion: 1, group: "Curve to Mesh", geometry: { Curve: input(result.outputs, "Curve") } }, { outputDirectory: await fresh("preview") });
    await assert.rejects(
      session.run({ schemaVersion: 1, group: "Curve to Mesh", geometry: { Curve: input(tube.outputs, "Mesh") } }, { outputDirectory: refused }),
      /Curve to Mesh: geometry 'Curve' expects curve geometry, but received a mesh/,
    );
    await assert.rejects(session.run({ schemaVersion: 1, group: "No Such Group" }, { outputDirectory: refused }), /the library has no group named 'No Such Group'/);
    assert.deepEqual(await tree(refused), []);

    // A run's directory is never a preview's: its receipt would then sit beside other bytes.
    const run = await ordinary({ group: "Spiral", values: { Turns: 1.5 } });
    await assert.rejects(
      session.run({ schemaVersion: 1, group: "Spiral", values: { Turns: 4 } }, { outputDirectory: path.dirname(run.receipt.path) }),
      /holds a run's geometry-nodes\.receipt\.json; a preview is written to a directory of its own/,
    );
    assert.equal(sha(await readFile(run.outputs.Curve!.sidecar.path)), run.outputs.Curve!.sidecar.sha256, "the run's files are untouched");
  } finally {
    await session.close();
  }
});

function sha(data: Uint8Array) {
  return new Bun.CryptoHasher("sha256").update(data).digest("hex");
}

test("fifty requests leave Blender's data blocks where they were", { skip, timeout: TIMEOUT }, async () => {
  const { preview, cache } = await rig();
  const session = preview.openGeometryPreview({ cacheDirectory: cache });
  try {
    const show = async (request: Request) => session.run({ schemaVersion: 1, ...request }, { outputDirectory: await fresh("preview") });
    const spiral = await show({ group: "Spiral" });
    const built = session.status().families.find((family) => family.family === "starter")!;
    const atStart = built.dataBlocks;
    assert.ok(atStart > 0);
    // Wrapper trees and host objects (every request), imported curves, meshes and their materials (the inputs).
    const tube = await show({ group: "Curve to Mesh", geometry: { Curve: input(spiral.outputs, "Curve") } });
    for (let index = 0; index < 50; index += 1) {
      const turn = index % 3;
      if (turn === 0) {
        await show({ group: "Spiral", values: { Turns: 1 + index / 10 } });
      } else if (turn === 1) {
        await show({ group: "Curve to Mesh", values: { Radius: 0.05 + index / 500 }, geometry: { Curve: input(spiral.outputs, "Curve") } });
      } else {
        await show({ group: "Scatter on Surface", values: { Density: 5, Seed: index }, geometry: { Surface: input(tube.outputs, "Mesh"), Instance: input(tube.outputs, "Mesh") } });
      }
      assert.equal(session.status().families[0]!.dataBlocks, atStart, `after request ${index + 1}`);
    }
    const status = session.status();
    assert.equal(status.families[0]!.runs, 52);
    assert.equal(status.started, 1, "one Blender answered them all");
  } finally {
    await session.close();
  }
});

test("a given-up request rejects at once; its Blender answers the next, or is replaced when it runs on", { skip, timeout: TIMEOUT }, async () => {
  const { preview, cache } = await rig();
  // The patient session leaves a given-up request to finish however long it takes; the hasty one not at all. (By
  // default a session waits as long as the family took to build, and at least two seconds.)
  const patient = preview.openGeometryPreview({ cacheDirectory: cache, abandonAfter: 300 });
  const hasty = preview.openGeometryPreview({ cacheDirectory: cache, abandonAfter: 0 });
  try {
    // A tube of 300,000 vertices along a spiral of a hundred turns: long enough to be given up while it runs.
    const long = await patient.run({ schemaVersion: 1, group: "Spiral", values: { Turns: 100, Resolution: 256 } }, { outputDirectory: await fresh("preview") });
    const slow = { schemaVersion: 1 as const, group: "Curve to Mesh", values: { Resolution: 12 }, geometry: { Curve: input(long.outputs, "Curve") } };
    const quick = { schemaVersion: 1 as const, group: "Spiral", values: { Turns: 2.5 } };
    const expected = await bytes((await patient.run(quick, { outputDirectory: await fresh("preview") })).outputs);

    for (const [session, replaced] of [[patient, false], [hasty, true]] as const) {
      if (session === hasty) {
        await session.run(quick, { outputDirectory: await fresh("preview") });
      }
      const pid = session.status().families[0]!.pid;
      // One request given up while Blender evaluates it, one given up while it waits behind that, and one wanted.
      const running = new AbortController(), waiting = new AbortController();
      const abandoned = await fresh("preview");
      let evaluating!: () => void;
      const began = new Promise<void>((resolve) => {
        evaluating = resolve;
      });
      const first = session.run(slow, { outputDirectory: abandoned, signal: running.signal, onPhase: (phase) => phase.phase === "running" && evaluating() });
      first.catch(() => {});
      await began;
      const second = session.run(quick, { outputDirectory: abandoned, signal: waiting.signal });
      second.catch(() => {});
      const third = session.run(quick, { outputDirectory: await fresh("preview") });
      const before = performance.now();
      running.abort();
      waiting.abort();
      await assert.rejects(first, { name: "AbortError" });
      await assert.rejects(second, { name: "AbortError" });
      assert.ok(performance.now() - before < 1000, "both are rejected at once");
      const result = await third;
      assert.ok(same(await bytes(result.outputs), expected), "the next request is answered, with its own geometry");
      assert.deepEqual(await tree(abandoned), [], "a given-up request writes nothing");
      assert.equal(result.preview && result.built, replaced, replaced ? "the Blender that ran on was replaced" : "the Blender finished and kept its trees");
      assert.equal(session.status().families[0]!.pid === pid, !replaced);
      console.log(`given up, ${replaced ? "replaced at once" : "left to finish"}: the next request answered after ${((performance.now() - before) / 1000).toFixed(2)} s`);
    }
  } finally {
    await patient.close();
    await hasty.close();
  }
});

test("an edited family module is built again by the next request, and its change shows", { skip, timeout: TIMEOUT }, async () => {
  const { preview, nodes, cache, tree: root } = await rig();
  const session = preview.openGeometryPreview({ cacheDirectory: cache });
  const module = path.join(root, LIBRARY, "starter.py");
  const original = await readFile(module);
  try {
    const request = { schemaVersion: 1 as const, group: "Spiral" };
    const first = await session.run(request, { outputDirectory: await fresh("preview") });
    const kept = await session.run(request, { outputDirectory: await fresh("preview") });
    assert.deepEqual([first.preview && first.built, kept.preview && kept.built], [true, false]);
    const pid = session.status().families[0]!.pid;

    // The edit: every group the family builds gets twice the spiral's default turns.
    await appendFile(module, [
      "", "", "_build_before_edit = build", "", "",
      "def build(core):", "    makers = _build_before_edit(core)", "    def edited():", "        tree = makers[SPIRAL]()",
      "        next(item for item in tree.interface.items_tree if item.name == 'Turns').default_value = 4.0",
      "        return tree", "    return {**makers, SPIRAL: edited}", "",
    ].join("\n"));
    const listing = await nodes.listGeometryNodeGroups({ cacheDirectory: cache });
    assert.equal(listing.groups.find((group) => group.name === "Spiral")!.inputs.find((socket) => socket.name === "Turns")!.default, 4);
    const edited = await session.run(request, { outputDirectory: await fresh("preview") });
    assert.equal(edited.preview && edited.built, true, "the edited module is built again");
    assert.notEqual(session.status().families[0]!.pid, pid, "in another Blender");
    assert.equal(session.status().replaced, 1);
    assert.notEqual(edited.cacheKey, first.cacheKey);
    assert.equal(edited.outputs.Curve!.summary.curves!.points, 4 * 32 + 1, "the spiral has the edit's four turns");
    assert.equal(first.outputs.Curve!.summary.curves!.points, 2 * 32 + 1);
    assert.ok(same(await bytes(edited.outputs), await bytes((await ordinary({ group: "Spiral" })).outputs)), "and the edited library's ordinary bytes");
  } finally {
    await session.close();
    await Bun.write(module, original);
  }
});

test("another runner's group runs as an ordinary step, and the result says so", { skip, timeout: TIMEOUT }, async () => {
  const { preview, cache } = await rig();
  const session = preview.openGeometryPreview({ cacheDirectory: cache });
  try {
    const spiral = await session.run({ schemaVersion: 1, group: "Spiral" }, { outputDirectory: await fresh("preview") });
    const tube = await session.run({ schemaVersion: 1, group: "Curve to Mesh", values: { Resolution: 24 }, geometry: { Curve: input(spiral.outputs, "Curve") } }, { outputDirectory: await fresh("preview") });
    const request = { group: "Simplify Mesh", values: { Triangles: 400 }, geometry: { Mesh: input(tube.outputs, "Mesh") } };
    const phases: string[] = [];
    const out = await fresh("preview");
    const result = await session.run({ schemaVersion: 1, ...request }, { outputDirectory: out, onPhase: (phase) => phases.push(phase.phase) });
    assert.equal(result.preview, false);
    assert.deepEqual(phases, ["ordinary"]);
    assert.match(result.preview ? "" : result.reason, /Simplify Mesh is a mesh operation, which runs through its own runner: it ran as an ordinary step/);
    assert.ok((await tree(out)).includes("geometry-nodes.receipt.json"), "with a run's receipt");
    assert.ok(!(await tree(out)).includes(GEOMETRY_PREVIEW_FILE));
    assert.ok(same(await bytes(result.outputs), await bytes((await ordinary(request)).outputs)));
    assert.equal(session.status().ordinary, 1);
  } finally {
    await session.close();
  }
});

test("clean up", { skip, timeout: TIMEOUT }, async () => {
  if (rigPromise) {
    await rm((await rigPromise).work, { recursive: true, force: true });
  }
});
