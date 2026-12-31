// A whole graph on one warm Blender against cold runs (docs/geometry-nodes.md#a-warm-blender, #1247): node groups, every
// mesh operation (Bake Rock Surface with its scans among them) and the world generators whose sources are fetched. The
// cold run is the oracle: every file a step writes, its cache key and its receipts must be the same bytes, in another
// order and a second time as well. The check is shown to catch a step that does differ, and no Blender outlives its
// caller, killed in the middle of a bake too. Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { WarmBlender, type BlenderStep } from "../../../src/blender-warm.ts";
import { runGeometryNodeGroup, withWarmGeometryNodes, type GeometryInput, type GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import { sha256Bytes } from "../../../src/hash.ts";
import { waitForExit, warmProcesses } from "../../warm-blender-helpers.ts";

const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const TIMEOUT = 900_000, ROOT = path.resolve(import.meta.dirname, "../../..");
type Step = { name: string; group: string; values?: Record<string, GeometryNodeValue>; geometry?: Record<string, [step: string, output?: string]> };
const LEVELS = [1, 2, 3] as const;
const GRAPH: Step[] = [
  { name: "rock", group: "Bedded Rock", values: { Seed: 5401, Width: 12.06, Depth: 7.792, Height: 4.462, "Lean X": 0.3, "Lean Y": -0.1, Taper: 0.2, Detail: 0.12 } },
  { name: "low", group: "Simplify Mesh", values: { Triangles: 2000, "Part Triangles": 16 }, geometry: { Mesh: ["rock"] } },
  { name: "surface", group: "Bake Rock Surface", values: { "Texture Size": 128, Samples: 1, Margin: 1 }, geometry: { Detailed: ["rock"], Mesh: ["low"] } },
  { name: "maps", group: "Bake Maps", values: { "Texture Size": 128, Samples: 1, Margin: 1 }, geometry: { Detailed: ["rock"], Mesh: ["low"] } },
  { name: "levels", group: "Levels of Detail", geometry: { Mesh: ["surface"] } },
  { name: "hull", group: "Collision Mesh", values: { "Lean X": 0.3, "Lean Y": -0.1 }, geometry: { Mesh: ["rock"] } },
  { name: "check", group: "Check Levels", geometry: { Mesh: ["surface"], ...Object.fromEntries(LEVELS.map((n) => [`Level ${n}`, ["levels", `Level ${n}`] as [string, string]])) } },
  { name: "atlas", group: "Pack Atlas", values: { "Atlas Size": 256, Margin: 1 }, geometry: { "Mesh 1": ["surface"], "Mesh 2": ["levels", "Level 1"] } },
  { name: "spiral", group: "Spiral", values: { Turns: 1.25, Resolution: 10 } },
  ...(existsSync(path.join(ROOT, ".asset-tooling/world-sources/ant.py")) ? [
    { name: "house", group: "French House" }, { name: "mountain", group: "Infinigen Mountain" }, { name: "boulder", group: "Infinigen Boulder" },
  ] : []),
  ...(existsSync(path.join(ROOT, ".asset-tooling/world-sources/mtree.whl")) ? [{ name: "tree", group: "MTree", values: { Leaves: 2 } }] : []),
];

let workPromise: Promise<string> | undefined;
const work = () => (workPromise ??= mkdtemp(path.join(os.tmpdir(), "warm-graph-")));
/** Run the steps into `out`, reading each one's inputs from `inputs` (the cold run's outputs, so any order works). */
async function run(steps: Step[], out: string, inputs = out) {
  const files: Record<string, Record<string, string>> = {}, keys: Record<string, string> = {};
  for (const step of steps) {
    const geometry = Object.fromEntries(Object.entries(step.geometry ?? {}).map(([socket, [from, output = "Mesh"]]): [string, GeometryInput] => {
      const base = path.join(inputs, from, output.toLowerCase().replaceAll(" ", "-"));
      return [socket, { glb: `${base}.glb`, sidecar: `${base}.geometry.json` }];
    }));
    const directory = path.join(out, step.name);
    const result = await runGeometryNodeGroup({ schemaVersion: 1, group: step.group, values: step.values ?? {}, geometry }, { outputDirectory: directory, cacheDirectory: path.join(await work(), "cache"), replay: true });
    keys[step.name] = result.cacheKey;
    files[step.name] = Object.fromEntries(await Promise.all((await readdir(directory)).sort().map(async (file) => [file, sha256Bytes(new Uint8Array(await readFile(path.join(directory, file))))] as const)));
  }
  return { files, keys };
}
let coldPromise: ReturnType<typeof run> | undefined;
const cold = async () => (coldPromise ??= run(GRAPH, path.join(await work(), "cold")));

test("every step of a graph writes the cold run's bytes, keys and receipts on one warm Blender", { skip, timeout: TIMEOUT }, async (t) => {
  for (const file of ["ant.py", "mtree.whl"]) if (!existsSync(path.join(ROOT, ".asset-tooling/world-sources", file))) t.diagnostic(`${file} is not fetched: its generators are not covered`);
  const expected = await cold(), inputs = path.join(await work(), "cold"), steps: BlenderStep[] = [];
  const blenders = new Set<number>();
  await withWarmGeometryNodes(async () => {
    for (const [index, order] of [GRAPH, [...GRAPH].reverse()].entries()) {
      const warm = await run(order, path.join(await work(), `warm-${index}`), inputs);
      for (const { name } of GRAPH) assert.deepEqual({ files: warm.files[name], key: warm.keys[name] }, { files: expected.files[name], key: expected.keys[name] }, `${name}, pass ${index + 1}`);
      for (const pid of warmProcesses(process.pid)) blenders.add(pid);
    }
  }, { check: "off", steps });
  const runs = steps.filter((step) => step.asset === "geometry-nodes.run");
  assert.deepEqual([runs.length, runs.filter((step) => step.mode === "warm").length], [2 * GRAPH.length, 2 * GRAPH.length]);
  assert.equal(blenders.size, 1, "one Blender ran all of it");
  assert.deepEqual(warmProcesses(process.pid), []);
});

test("the check compares each group once, keeps that for later sessions, and catches a step that differs", { skip, timeout: TIMEOUT }, async () => {
  await cold();
  const inputs = path.join(await work(), "cold"), verdicts = path.join(await work(), "verdicts");
  const some = GRAPH.filter((step) => ["low", "levels", "spiral"].includes(step.name));
  const session = async (cacheDirectory: string, runner?: string) => {
    const steps: BlenderStep[] = [], original = process.env.ASSET_TOOLING_BLENDER!;
    if (runner) process.env.ASSET_TOOLING_BLENDER = runner;
    try {
      const made = await withWarmGeometryNodes(async () => run(some, path.join(await work(), "checked"), inputs), { cacheDirectory, steps });
      return { made, steps: steps.filter((step) => step.asset === "geometry-nodes.run") };
    } finally { process.env.ASSET_TOOLING_BLENDER = original; }
  };
  assert.deepEqual((await session(verdicts)).steps.map((step) => step.mode), ["checked", "checked", "checked"]);
  assert.deepEqual((await session(verdicts)).steps.map((step) => step.mode), ["warm", "warm", "warm"]);
  // A launcher whose warm Blender has a Python module patched, as an earlier run in the same process could leave it.
  const launcher = path.join(await work(), "skewed.sh"), skew = path.join(await work(), "skew.py");
  await writeFile(skew, SKEW);
  await writeFile(launcher, `#!/usr/bin/env bash\ncase "$*" in *warm_runner.py*) exec "${process.env.ASSET_TOOLING_BLENDER}" "\${@:1:5}" --python "${skew}" "\${@:6}";; esac\nexec "${process.env.ASSET_TOOLING_BLENDER}" "$@"\n`, { mode: 0o755 });
  const differing = await session(path.join(await work(), "skewed"), launcher);
  for (const step of differing.steps) assert.match(`${step.mode} ${step.reason}`, /^cold the warm output \([0-9a-f]{64}\) differs from the cold output/, step.recipe);
  const expected = await cold();
  for (const { name } of some) assert.deepEqual(differing.made.files[name], expected.files[name], `${name}: the cold output is what came back`);
});
/** Runs before warm_runner.py in the same Blender: every encoded file gains one byte. */
const SKEW = `import base64
import builtins
_b64encode = base64.b64encode
base64.b64encode = lambda data, *rest: _b64encode(bytes(data) + b"\\0", *rest)
`;

test("a bake killed with its caller, or on its own, leaves no Blender behind", { skip, timeout: TIMEOUT }, async () => {
  await cold();
  const inputs = path.join(await work(), "cold"), script = path.join(await work(), "caller.ts");
  const bake = { schemaVersion: 1, group: "Bake Rock Surface", values: { "Texture Size": 1024, Samples: 64 }, geometry: Object.fromEntries([["Detailed", "rock"], ["Mesh", "low"]].map(([socket, step]) => [socket, { glb: path.join(inputs, step!, "mesh.glb"), sidecar: path.join(inputs, step!, "mesh.geometry.json") }])) };
  await writeFile(script, `
    import { withWarmGeometryNodes, runGeometryNodeGroup } from ${JSON.stringify(path.join(ROOT, "src/geometry-nodes.ts"))};
    const options = { cacheDirectory: ${JSON.stringify(path.join(await work(), "cache"))}, outputDirectory: ${JSON.stringify(path.join(await work(), "killed"))}, replay: true };
    await withWarmGeometryNodes(() => runGeometryNodeGroup(${JSON.stringify(bake)}, options), { check: "off" }).catch((error) => { console.error(error.message); process.exit(7); });
  `);
  for (const end of ["the caller", "its Blender"] as const) {
    const caller = Bun.spawn([process.execPath, script], { stdout: "ignore", stderr: "pipe", env: process.env });
    let blenders: number[] = [];
    while (!blenders.length) { assert.equal(caller.exitCode, null, "the caller is running"); await Bun.sleep(100); blenders = warmProcesses(caller.pid); }
    await busy(blenders[0]!);
    if (end === "the caller") caller.kill("SIGKILL");
    else process.kill(blenders[0]!, "SIGKILL");
    await caller.exited;
    await waitForExit(blenders);
    if (end === "its Blender") {
      assert.equal(caller.exitCode, 7);
      assert.match(await new Response(caller.stderr).text(), /running 'Bake Rock Surface': warm Blender exited \(SIGKILL\)/);
    }
  }
  // Within one process: the killed Blender is replaced for the next step.
  const pool = new WarmBlender({ workers: 1 });
  try {
    await pool.probe();
    process.kill(warmProcesses(process.pid)[0]!, "SIGKILL");
    while (pool.status().workers) await Bun.sleep(20);
    assert.equal((await pool.run(["probe"], os.tmpdir())).status, 0);
    assert.equal(pool.status().started, 2);
  } finally { await pool.close(); }
  assert.deepEqual(warmProcesses(process.pid), []);
});
/** Wait until `pid` is well into its bake: ten seconds of processor time. */
async function busy(pid: number) {
  for (;;) {
    const fields = (await readFile(`/proc/${pid}/stat`, "utf8")).split(") ")[1]!.split(" ");
    if (Number(fields[11]) + Number(fields[12]) > 1000) return;
    await Bun.sleep(100);
  }
}

test("clean up", { skip, timeout: TIMEOUT }, async () => {
  if (workPromise) await rm(await workPromise, { recursive: true, force: true });
});
