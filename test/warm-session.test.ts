// `withWarmBlender`, the session a graph's steps share (src/blender-warm.ts, #1247), on the stand-in Blender
// (test/fixtures/fake-blender.js): when Blender starts and stops, which verdicts later sessions keep, and that nothing
// is left behind when the steps fail or their process exits. On a real Blender: test/blender/limestone-rocks/warm-graph.test.ts.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { BLENDER_SCRIPT_BACKEND } from "../src/blender-script-backend.ts";
import { blenderScriptSpec } from "../src/blender-script-spec.ts";
import { WarmBlender, installWarmBlender, withWarmBlender, type BlenderStep, type WarmSessionOptions } from "../src/blender-warm.ts";
import { canonicalJson } from "../src/canonical.ts";
import { generateAsset } from "../src/core.ts";
import { sha256Bytes } from "../src/hash.ts";
import { waitForExit, warmProcesses } from "./warm-blender-helpers.ts";

/** Many processes start here, and the machine may be busy. */
const TIMEOUT = 60_000;
const FAKE_BLENDER = path.join(import.meta.dir, "fixtures", "fake-blender.js");

describe.skipIf(process.platform !== "linux")("a warm session (stand-in)", () => {
  let scratch = "", blender: string | undefined, made = 0;
  beforeAll(async () => {
    scratch = await mkdtemp(path.join(tmpdir(), "warm-session-"));
    blender = process.env.ASSET_TOOLING_BLENDER;
    process.env.ASSET_TOOLING_BLENDER = FAKE_BLENDER;
  });
  afterAll(async () => {
    if (blender === undefined) delete process.env.ASSET_TOOLING_BLENDER;
    else process.env.ASSET_TOOLING_BLENDER = blender;
    await rm(scratch, { recursive: true, force: true });
  });

  /** One step: `source` is the recipe, `module` a Python file it declares. Every step is a cache miss. */
  async function step(source: string, args: Record<string, unknown> = {}, module = "") {
    const workspace = path.join(scratch, `step-${(made += 1)}`);
    await mkdir(workspace, { recursive: true });
    await writeFile(path.join(workspace, "recipe.py"), source);
    await writeFile(path.join(workspace, "module.py"), module);
    const spec = blenderScriptSpec({
      assetId: "fake.step", blenderVersion: "5.2.2", arguments: { ...args, made }, output: "out.glb",
      inputs: { script: { path: "recipe.py", sha256: sha256Bytes(source) }, module: { path: "module.py", sha256: sha256Bytes(module) } },
    });
    await writeFile(path.join(workspace, "asset.json"), `${canonicalJson(spec)}\n`);
    await generateAsset(path.join(workspace, "asset.json"));
    return readFile(path.join(workspace, "out.glb"), "utf8");
  }
  async function session(options: WarmSessionOptions, ...runs: Array<() => Promise<unknown>>) {
    const steps: BlenderStep[] = [];
    await withWarmBlender(async () => { for (const run of runs) await run(); }, { ...options, steps });
    return steps.map((made) => [made.recipe, made.mode]);
  }

  test("Blender starts with the first step, runs them all, and is gone afterwards", async () => {
    const cold = BLENDER_SCRIPT_BACKEND.generate;
    await withWarmBlender(async () => {
      expect(warmProcesses(process.pid)).toEqual([]);
      await step("# a\n", { group: "A" });
      const [first] = warmProcesses(process.pid);
      expect(first).toBeGreaterThan(0);
      // A step inside or beside another session shares its Blender, which outlives the inner one.
      await Promise.all([withWarmBlender(() => step("# b\n", { group: "B" })), withWarmBlender(() => step("# c\n", { group: "C" }))]);
      expect(warmProcesses(process.pid)).toEqual([first!]);
    }, { check: "off" });
    expect(warmProcesses(process.pid)).toEqual([]);
    expect(BLENDER_SCRIPT_BACKEND.generate).toBe(cold);
  }, TIMEOUT);

  test("a process with its own warm Blender keeps it", async () => {
    const pool = await new WarmBlender({ workers: 1 }).start();
    const installed = installWarmBlender(pool, { check: "off" });
    try {
      expect(await session({}, () => step("# own\n"))).toEqual([["recipe.py", "warm"]]);
      expect(pool.status()).toMatchObject({ ready: 1, runs: 2 });
    } finally {
      installed.restore();
      await pool.close();
    }
  }, TIMEOUT);

  test("a later session keeps the identical verdicts, for that group and those Python files only", async () => {
    const verdictDirectory = path.join(scratch, "verdicts"), same = (group: string, module?: string) => () => step("# same\n", { mode: "run", group }, module);
    expect(await session({ verdictDirectory }, same("A"), same("A"), same("B"))).toEqual([["recipe.py#A", "checked"], ["recipe.py#A", "warm"], ["recipe.py#B", "checked"]]);
    expect(await session({ verdictDirectory }, same("A"), same("B"), same("A", "# edited\n"))).toEqual([["recipe.py#A", "warm"], ["recipe.py#B", "warm"], ["recipe.py#A", "checked"]]);
    expect(await session({ verdictDirectory: path.join(scratch, "other") }, same("A"))).toEqual([["recipe.py#A", "checked"]]);
    expect(await session({ verdictDirectory, check: "always" }, same("A"))).toEqual([["recipe.py#A", "checked"]]);
  }, TIMEOUT);

  test("a recipe that differs warm, or crashes there, runs cold in every session and says why", async () => {
    const verdictDirectory = path.join(scratch, "differs");
    for (const [source, reason] of [["# WARM_DIFFERS\n", /^the warm output \S+ differs from the cold output/], ["# CRASH\n", /^the warm run failed: warm Blender exited/]] as const) {
      for (let again = 0; again < 2; again += 1) {
        const steps: BlenderStep[] = [];
        const outputs = await withWarmBlender(async () => [await step(source), await step(source), await step("# fine\n")], { verdictDirectory, steps });
        expect(steps.map((made) => made.mode)).toEqual(["cold", "cold", steps[2]!.mode]);
        for (const made of steps.slice(0, 2)) expect(made.reason).toMatch(reason);
        for (const output of outputs) expect(output).not.toEndWith(":warm\n");
      }
    }
    expect((await readdir(verdictDirectory)).length).toBe(1); // "# fine"
  }, TIMEOUT);

  test("a failing or cancelled step ends the session's Blender", async () => {
    await expect(withWarmBlender(() => step("# FAIL\n"), { check: "off" })).rejects.toThrow(/the recipe failed/);
    expect(warmProcesses(process.pid)).toEqual([]);

    const controller = new AbortController();
    const slow = withWarmBlender(() => step("# SLEEP\n"), { check: "off", signal: controller.signal });
    setTimeout(() => controller.abort(), 800);
    await expect(slow).rejects.toThrow(/cancelled/);
    expect(warmProcesses(process.pid)).toEqual([]);
  }, TIMEOUT);

  test("one caller's cancel leaves the others' steps alone", async () => {
    const controller = new AbortController();
    const gone = withWarmBlender(() => step("# gone\n"), { check: "off", signal: controller.signal });
    const kept = withWarmBlender(() => step("# kept\n"), { check: "off" });
    controller.abort();
    await expect(gone).rejects.toThrow(/cancelled/);
    expect(await kept).toStartWith("fake:");
    expect(warmProcesses(process.pid)).toEqual([]);
  }, TIMEOUT);

  test("no Blender outlives a process that exits, throws or is killed", async () => {
    const script = path.join(scratch, "caller.ts");
    await writeFile(script, `
      import { WarmBlender } from ${JSON.stringify(path.join(import.meta.dir, "../src/blender-warm.ts"))};
      import { warmProcesses } from ${JSON.stringify(path.join(import.meta.dir, "warm-blender-helpers.ts"))};
      await new WarmBlender({ workers: 1 }).start();
      console.log(warmProcesses(process.pid).join());
      if (process.argv[2] === "exit") process.exit(0);
      if (process.argv[2] === "throw") setTimeout(() => { throw new Error("the caller failed"); }, 0);
      setInterval(() => {}, 1000);
    `);
    for (const end of ["exit", "throw", "SIGTERM", "SIGKILL"]) {
      const caller = Bun.spawn([process.execPath, script, end], { stdout: "pipe", stderr: "ignore", env: process.env });
      const started = Number(new TextDecoder().decode((await caller.stdout.getReader().read()).value));
      expect(started).toBeGreaterThan(0);
      if (end.startsWith("SIG")) caller.kill(end as "SIGTERM");
      await caller.exited;
      await waitForExit([started]);
    }
  }, TIMEOUT);
});
