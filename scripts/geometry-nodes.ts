#!/usr/bin/env bun
// The Geometry Nodes producer's CLI (asset-tooling#1101, docs/geometry-nodes.md#cli). Prints JSON on stdout; a
// failure prints its diagnostic on stderr and exits 1.
//
//   bun scripts/geometry-nodes.ts list [--cache-dir <dir>]
//   bun scripts/geometry-nodes.ts run <request.json>... --out <dir> [--cache-dir <dir>] [--replay] [--warm]
//   bun scripts/geometry-nodes.ts library --blend <file.blend>
//
// `run` reads one request (geometry-nodes-request-v1; geometry paths relative to the request file) and writes every
// output's GLB and sidecar with geometry-nodes.receipt.json into --out. Several requests run in the order given, each
// into --out/<request file's name>, so a later one can read an earlier one's outputs; `--warm` runs them on one Blender
// (docs/geometry-nodes.md#a-warm-blender) and prints on stderr how each step ran. `library --blend` saves the reviewed
// library as a .blend to open in Blender; the library's source stays the Python modules in
// adapters/blender/geometry_nodes/.
import path from "node:path";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { blenderExecutable } from "../src/blender-script-backend.ts";
import { GEOMETRY_NODES_BLEND_SCRIPT_PATH, GEOMETRY_NODES_LIBRARY_PATH, listGeometryOperations, parseGeometryNodesRequest, runGeometryNodeGroup, withWarmGeometryNodes } from "../src/geometry-nodes.ts";
import type { BlenderStep } from "../src/blender-warm.ts";

const ROOT = path.resolve(import.meta.dir, "..");

function usage(): never {
  throw new Error("usage: geometry-nodes.ts list [--cache-dir <dir>] | run <request.json>... --out <dir> [--cache-dir <dir>] [--replay] [--warm] | library --blend <file>");
}

async function main(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { "cache-dir": { type: "string" }, out: { type: "string" }, replay: { type: "boolean" }, blend: { type: "string" }, warm: { type: "boolean" } },
  });
  const cacheDirectory = values["cache-dir"] === undefined ? undefined : path.resolve(values["cache-dir"]);
  const cache = cacheDirectory === undefined ? {} : { cacheDirectory };
  const [command, ...rest] = positionals;
  if (command === "list" && rest.length === 0) {
    return listGeometryOperations(cache);
  }
  if (command === "run" && rest.length > 0) {
    if (values.out === undefined) usage();
    const out = path.resolve(values.out);
    const names = rest.map((file) => path.basename(file, path.extname(file)));
    if (new Set(names).size !== names.length) throw new Error("two request files have the same name; each names its own output directory");
    const run = async (file: string, outputDirectory: string) => {
      const requestPath = path.resolve(file);
      const request = parseGeometryNodesRequest(JSON.parse(await readFile(requestPath, "utf8")));
      return runGeometryNodeGroup(request, { ...cache, outputDirectory, baseDirectory: path.dirname(requestPath), ...(values.replay ? { replay: true } : {}) });
    };
    const all = async () => {
      if (rest.length === 1) return run(rest[0]!, out);
      const results: Record<string, Awaited<ReturnType<typeof run>>> = {};
      for (const [index, file] of rest.entries()) results[names[index]!] = await run(file, path.join(out, names[index]!));
      return results;
    };
    if (!values.warm) return all();
    // A signal ends this process through `exit`, which takes the warm Blender along.
    for (const [signal, status] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]] as const) process.once(signal, () => process.exit(status));
    const steps: BlenderStep[] = [];
    try {
      return await withWarmGeometryNodes(all, { ...cache, steps });
    } finally {
      for (const step of steps) console.error(`${step.recipe}: ${step.mode}, ${step.seconds} s${step.reason ? ` (${step.reason})` : ""}`);
    }
  }
  if (command === "library" && rest.length === 0 && values.blend !== undefined) {
    const target = path.resolve(values.blend);
    const save = Bun.spawnSync([blenderExecutable(), "--background", "--factory-startup", "--python-exit-code", "1", "--python",
      path.join(ROOT, GEOMETRY_NODES_BLEND_SCRIPT_PATH), "--", "--save", target], { stdout: "pipe", stderr: "pipe" });
    if (save.exitCode !== 0) throw new Error(`saving the library failed: ${save.stderr.toString().slice(-2000)}`);
    return { library: GEOMETRY_NODES_LIBRARY_PATH, blend: target };
  }
  usage();
}

try {
  console.log(JSON.stringify(await main(Bun.argv.slice(2)), null, 2));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
