import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { playgroundHandler } from "../scripts/material-playground.ts";
import { defaultMaterialPreset } from "../src/procedural-materials.ts";

const repositoryRoot = path.join(import.meta.dir, "..");

// The playground's local server and its build CLI's argument handling (#873).
describe("material playground server", () => {
  const withServer = async (run: (handle: (request: Request) => Promise<Response>, dirs: { pageDir: string; presetDir: string }) => Promise<void>) => {
    const scratch = await mkdtemp(path.join(tmpdir(), "material-playground-server-"));
    try {
      const pageDir = path.join(scratch, "page"), presetDir = path.join(scratch, "presets");
      await mkdir(path.join(pageDir, "basis"), { recursive: true });
      await mkdir(path.join(pageDir, "style"), { recursive: true });
      await writeFile(path.join(pageDir, "index.html"), "<!doctype html>page");
      await writeFile(path.join(pageDir, "style", "index.html"), "<!doctype html>style");
      const handle = playgroundHandler({ pageDir, presetDir, referenceDir: path.join(scratch, "references"), recipeDir: path.join(scratch, "recipes") });
      await run(handle, { pageDir, presetDir });
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  };
  const origin = "http://127.0.0.1:4174";

  test("a directory path serves its index or 404, never the directory", async () => {
    await withServer(async (handle) => {
      expect(await (await handle(new Request(`${origin}/`))).text()).toBe("<!doctype html>page");
      expect(await (await handle(new Request(`${origin}/style/`))).text()).toBe("<!doctype html>style");
      expect(await (await handle(new Request(`${origin}/style`))).text()).toBe("<!doctype html>style");
      expect((await handle(new Request(`${origin}/basis`))).status).toBe(404);
      expect((await handle(new Request(`${origin}/basis/`))).status).toBe(404);
      expect((await handle(new Request(`${origin}/missing.js`))).status).toBe(404);
      // Without --from the bundle and reference roots serve nothing.
      expect((await handle(new Request(`${origin}/bundles/characters/humanoid.clothing/`))).status).toBe(404);
      expect((await handle(new Request(`${origin}/references/`))).status).toBe(404);
    });
  });

  test("a preset is saved only from the page's own origin", async () => {
    await withServer(async (handle, { presetDir }) => {
      const preset = { ...defaultMaterialPreset("cloth"), id: "cloth.test" };
      const save = (headers: Record<string, string>) => handle(new Request(`${origin}/api/presets/cloth.test`, { method: "PUT", headers, body: JSON.stringify(preset) }));
      for (const other of ["https://example.com", "http://127.0.0.1:4175", "http://localhost:4174", "null"]) {
        const refused = await save({ origin: other });
        expect({ other, status: refused.status }).toEqual({ other, status: 403 });
      }
      expect(await Bun.file(path.join(presetDir, "cloth.test.json")).exists()).toBe(false);
      expect((await save({ origin })).status).toBe(200);
      expect(JSON.parse(await readFile(path.join(presetDir, "cloth.test.json"), "utf8")).id).toBe("cloth.test");
      // A request without an Origin is not a browser page's.
      expect((await save({})).status).toBe(200);
    });
  });
});

describe("material CLIs", () => {
  const run = (script: string, ...args: string[]) => spawnSync("bun", [path.join(repositoryRoot, "scripts", script), ...args], { encoding: "utf8", cwd: repositoryRoot });

  test("an option without its value is a usage error, not a crash", () => {
    for (const [script, args] of [
      ["build-procedural-material.ts", ["--out"]],
      ["build-procedural-material.ts", ["--seeds", "--ktx2"]],
      ["material-playground.ts", ["--no-serve", "--from"]],
      ["material-playground.ts", ["--port"]],
    ] as const) {
      const result = run(script, ...args);
      expect({ script, args, status: result.status, usage: /needs a value\nusage: bun scripts\//.test(result.stderr), trace: /\n\s+at /.test(result.stderr) })
        .toEqual({ script, args, status: 2, usage: true, trace: false });
    }
  }, 60_000);
});
