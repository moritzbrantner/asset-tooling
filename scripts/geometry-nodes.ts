#!/usr/bin/env bun
// The Geometry Nodes producer's CLI (asset-tooling#1101, docs/geometry-nodes.md#cli). Prints JSON on stdout; a
// failure prints its diagnostic on stderr and exits 1.
//
//   bun scripts/geometry-nodes.ts list [--cache-dir <dir>]
//   bun scripts/geometry-nodes.ts run <request.json> --out <dir> [--cache-dir <dir>] [--replay]
//   bun scripts/geometry-nodes.ts library --blend <file.blend>
//
// `run` reads one request (geometry-nodes-request-v1; geometry paths relative to the request file) and writes every
// output's GLB and sidecar with geometry-nodes.receipt.json into --out. `library --blend` saves the reviewed library
// as a .blend to open in Blender; the library's source stays the Python modules in adapters/blender/geometry_nodes/.
import path from "node:path";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { blenderExecutable } from "../src/blender-script-backend.ts";
import { GEOMETRY_NODES_BLEND_SCRIPT_PATH, GEOMETRY_NODES_LIBRARY_PATH, listGeometryOperations, parseGeometryNodesRequest, runGeometryNodeGroup } from "../src/geometry-nodes.ts";

const ROOT = path.resolve(import.meta.dir, "..");

function usage(): never {
  throw new Error("usage: geometry-nodes.ts list [--cache-dir <dir>] | run <request.json> --out <dir> [--cache-dir <dir>] [--replay] | library --blend <file>");
}

async function main(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { "cache-dir": { type: "string" }, out: { type: "string" }, replay: { type: "boolean" }, blend: { type: "string" } },
  });
  const cacheDirectory = values["cache-dir"] === undefined ? undefined : path.resolve(values["cache-dir"]);
  const cache = cacheDirectory === undefined ? {} : { cacheDirectory };
  const [command, ...rest] = positionals;
  if (command === "list" && rest.length === 0) {
    return listGeometryOperations(cache);
  }
  if (command === "run" && rest.length === 1) {
    if (values.out === undefined) usage();
    const requestPath = path.resolve(rest[0]!);
    const request = parseGeometryNodesRequest(JSON.parse(await readFile(requestPath, "utf8")));
    return runGeometryNodeGroup(request, {
      ...cache, outputDirectory: path.resolve(values.out), baseDirectory: path.dirname(requestPath), ...(values.replay ? { replay: true } : {}),
    });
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
