#!/usr/bin/env bun
// The humanoid joint limits check (#914) on built clips: every rotation key of every clip in the given GLB/glTF files
// (a figure bundle's character, its `<key>.clips.<family>.glb` downloads, a candidate's clip libraries) against
// assets/descriptors/humanoid.ranger.joint-limits.json. Prints one line per key outside a limit (clip, frame, joint,
// axis) and exits 1 when there is any.
//
//   bun scripts/check-joint-limits.ts <file.glb|.gltf> ... [--json] [--limit <table.json>] [--out <dir>]
//
// --out writes each file's clips kept inside the limits (src/humanoid-joint-limits.ts: the lossless transfers, then the
// clamp) to <dir>/<name>.glb, uncompressed, and checks those instead. The figure build limits its clips itself
// (scripts/build-ranger-character.ts); --out is for looking at or re-baking clips already published.
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import { formatViolation, jointLimitViolations, limitDocumentClips, readJointLimits, type JointLimitViolation } from "../src/humanoid-joint-limits.ts";

function parseArgs(argv: string[]) {
  const files: string[] = [];
  let json = false, limit: string | undefined, out: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--json") json = true;
    else if (arg === "--limit") limit = argv[++i];
    else if (arg === "--out") out = argv[++i];
    else if (arg.startsWith("--")) throw new Error(`unknown option ${arg}`);
    else files.push(arg);
  }
  if (!files.length) throw new Error("usage: check-joint-limits.ts <file.glb|.gltf> ... [--json] [--limit <table.json>] [--out <dir>]");
  return { files, json, limit, out };
}

if (import.meta.main) {
  const args = parseArgs(process.argv.slice(2));
  const table = readJointLimits(args.limit);
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
  const results: { file: string; clips: number; changedClips?: number; violations: JointLimitViolation[] }[] = [];
  for (const file of args.files) {
    const document = await io.read(file);
    let changedClips: number | undefined;
    let name = file;
    if (args.out) {
      changedClips = new Set(limitDocumentClips(document, table).map((report) => report.clip)).size;
      for (const extension of document.getRoot().listExtensionsUsed()) if (extension.extensionName === "EXT_meshopt_compression") extension.dispose();
      await mkdir(args.out, { recursive: true });
      name = path.join(args.out, `${path.basename(file, path.extname(file))}.glb`);
      for (const buffer of document.getRoot().listBuffers()) buffer.setURI("");
      await writeFile(name, await io.writeBinary(document));
    }
    results.push({ file: name, clips: document.getRoot().listAnimations().length, ...(changedClips === undefined ? {} : { changedClips }), violations: jointLimitViolations(document, table) });
  }
  if (args.json) console.log(JSON.stringify(results, null, 2));
  else {
    for (const result of results) {
      const changed = result.changedClips === undefined ? "" : `, ${result.changedClips} limited`;
      console.log(`${result.file}: ${result.clips} clips${changed}, ${result.violations.length ? `${result.violations.length} keys outside the joint limits` : "inside the joint limits"}`);
      for (const violation of result.violations.slice(0, 50)) console.log(`  ${formatViolation(violation)}`);
      if (result.violations.length > 50) console.log(`  ... ${result.violations.length - 50} more`);
    }
  }
  process.exit(results.some((result) => result.violations.length) ? 1 : 0);
}
