// The pinned downloads CI keeps between runs (validate.yml, .github/actions/build-release). The scripts that fetch them
// check the SHA-256 of a file that is already there, so a cached file is used only when it is the pinned one.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { sha256Bytes } from "../src/hash.ts";

const PINNED = "the pinned bytes", WRONG = "other bytes here", WORLD = ".asset-tooling/world-sources", ARCHIVE = "cache/mtree/modular_tree.zip", COACD = "cache/coacd/coacd.whl";
let root: string, server: ReturnType<typeof Bun.serve>, requests: string[], answer: () => Response;

beforeAll(() => {
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => (requests.push(new URL(request.url).pathname), answer()) });
  // The scripts as they are, in a tree of their own whose pins name this server.
  root = mkdtempSync(join(tmpdir(), "asset-pinned-"));
  for (const file of ["scripts/fetch-world-sources.ts", "scripts/install-mtree.ts", "scripts/install-coacd.ts", "src/hash.ts"]) cpSync(file, join(root, file));
  const pin = (name: string) => ({ url: `${server.url}${name}`, sha256: sha256Bytes(Buffer.from(PINNED)) });
  mkdirSync(join(root, "adapters/blender"), { recursive: true });
  writeFileSync(join(root, "adapters/blender/world-sources.json"), JSON.stringify({ "ant.py": pin("ant.py"), "mtree.whl": pin("mtree.whl") }));
  for (const [module, archive] of [["src/mtree.ts", "mtree.zip"], ["src/coacd.ts", "coacd.whl"]] as const) {
    let source = readFileSync(module, "utf8");
    for (const [value, replacement] of [
      [/byteLength: \d+/, `byteLength: ${PINNED.length}`], [/ sha256: "[0-9a-f]{64}"/, ` sha256: "${pin("").sha256}"`], [/download: "[^"]+"/, `download: "${pin(archive).url}"`],
    ] as const) {
      expect(source).toMatch(value);
      source = source.replace(value, replacement);
    }
    writeFileSync(join(root, module), source);
  }
});
afterAll(async () => {
  await server.stop(true);
  rmSync(root, { recursive: true, force: true });
});

const TOOLS = [
  { name: "fetch-world-sources.ts", args: [] as string[], files: { "ant.py": `${WORLD}/ant.py`, "mtree.whl": `${WORLD}/mtree.whl` } },
  { name: "install-mtree.ts", args: [ARCHIVE], files: { "mtree.zip": ARCHIVE } },
  { name: "install-coacd.ts", args: [COACD], files: { "coacd.whl": COACD } },
];

/** Runs `tool` over `cached` files; its exit code, the files it asked the source for and what it left there. */
async function run(tool: (typeof TOOLS)[number], cached: string | undefined, source: () => Response) {
  requests = [];
  answer = source;
  for (const file of Object.values(tool.files)) {
    rmSync(join(root, file), { force: true });
    if (cached === undefined) continue;
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), cached);
  }
  const child = Bun.spawn([process.execPath, `scripts/${tool.name}`, ...tool.args], { cwd: root, stdout: "ignore", stderr: "ignore" });
  const code = await child.exited;
  const left = Object.values(tool.files).map((file) => existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8") : undefined);
  return { code, requests: requests.toSorted(), left };
}

for (const tool of TOOLS) {
  const all = Object.keys(tool.files).map((name) => `/${name}`).sort(), pinned = Object.keys(tool.files).map(() => PINNED);
  test(`${tool.name} asks the source for nothing when the cached files match their pins`, async () => {
    // The source is down: this is the run the cache is for.
    expect(await run(tool, PINNED, () => new Response("down", { status: 503 }))).toEqual({ code: 0, requests: [], left: pinned });
  }, 20_000);

  test(`${tool.name} replaces a cached file whose checksum is wrong`, async () => {
    expect(await run(tool, WRONG, () => new Response(PINNED))).toEqual({ code: 0, requests: all, left: pinned });
  }, 20_000);

  test(`${tool.name} fails when a cached file is wrong and the source has no right one`, async () => {
    const result = await run(tool, WRONG, () => new Response("gone", { status: 404 }));
    expect(result.code).not.toBe(0);
    expect((await run(tool, WRONG, () => new Response(WRONG))).code).not.toBe(0);
    expect((await run(tool, undefined, () => new Response(WRONG))).left).not.toContain(WRONG);
  }, 20_000);
}

/** The steps of a workflow or action file, by name. A Windows checkout has CRLF line ends. */
const steps = (file: string) => new Map(readFileSync(file, "utf8").replaceAll("\r\n", "\n").split(/\n {4,6}- /).map((step) => [/(?:^|\n) *name: (.*)/.exec(step)?.[1] ?? "", step]));

test("CI checks the pinned files after restoring them, hit or not, and both callers share a key", () => {
  const validate = steps(".github/workflows/validate.yml"), release = steps(".github/actions/build-release/action.yml");
  for (const [file, cache, check] of [
    [validate, "Cache the pinned MTree archive", "Acquire pinned MTree"], [validate, "Cache the pinned world sources", "Fetch pinned world sources"],
    [release, "Cache the pinned MTree archive", "Acquire pinned MTree"], [release, "Cache the pinned Modular Tree", "Fetch pinned Modular Tree"],
    [validate, "Cache the pinned CoACD wheel", "Acquire pinned CoACD"], [release, "Cache the pinned CoACD wheel", "Acquire pinned CoACD"],
  ] as const) {
    const names = [...file.keys()], condition = (name: string) => /\n *if: (.*)/.exec(file.get(name)!)?.[1];
    expect(names.indexOf(cache), cache).toBeGreaterThan(-1);
    expect(names.indexOf(check), check).toBe(names.indexOf(cache) + 1);
    // The same condition, so nothing such as `cache-hit` skips the check.
    expect(condition(check), check).toBe(condition(cache)!);
    expect(file.get(check)).toMatch(/bun scripts\/(install-mtree|install-coacd|fetch-world-sources)\.ts/);
  }
  const key = (step: string) => /\n *key: (.*)/.exec(step)![1]!;
  for (const step of ["Cache the pinned MTree archive", "Cache the pinned CoACD wheel"]) expect(key(release.get(step)!)).toBe(key(validate.get(step)!));
  expect(key(release.get("Cache the pinned Modular Tree")!)).toBe(key(validate.get("Cache the pinned world sources")!).replace("${{ matrix.worldSources }}", "mtree"));
});
