#!/usr/bin/env bun
// A stand-in for Blender in the warm Blender's tests without Blender (test/recipe-server.test.ts, #1067). Launched as
// Blender is (`<launcher arguments> --python <script> -- <arguments>`), it runs as the cold backend's script_runner.py
// or as warm_runner.py, and in both computes the same output from the request file the backend wrote, so a warm and a
// cold run agree exactly when their requests do. A recipe script's text steers it: WARM_DIFFERS (the warm output
// differs), SLEEP (takes five seconds), CRASH (the warm process dies mid-run), FAIL (the run fails).
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import path from "node:path";

const argv = process.argv.slice(2);
const script = argv[argv.indexOf("--python") + 1] ?? "";
const args = argv.slice(argv.indexOf("--") + 1);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One runner invocation in `cwd`: its exit status and what it printed. */
async function emulate(runnerArgs, cwd, warm) {
  if (runnerArgs[0] === "probe") {
    return {
      status: 0, stderr: "",
      stdout: JSON.stringify([
        { id: "blender-script-runner", version: "1", sha256: "fake" },
        { id: "blender", version: "5.2.2", versionCycle: "release", buildHash: "fake", executableSha256: sha256(readFileSync(new URL(import.meta.url))) },
        { id: "blender-python", version: "3.13.0" },
      ]),
    };
  }
  const [, requestPath, outputPath, observationsPath] = runnerArgs;
  const requestBytes = readFileSync(requestPath);
  const request = JSON.parse(requestBytes.toString("utf8"));
  const source = readFileSync(path.join(cwd, request.scriptPath), "utf8");
  if (sha256(Buffer.from(source)) !== request.scriptSha256) return { status: 1, stdout: "", stderr: "script bytes changed after asset-tooling verified them" };
  if (source.includes("FAIL")) return { status: 1, stdout: "", stderr: "the recipe failed" };
  if (source.includes("SLEEP")) await sleep(5000);
  if (source.includes("CRASH") && warm) process.exit(3);
  writeFileSync(outputPath, `fake:${sha256(requestBytes)}${source.includes("WARM_DIFFERS") && warm ? ":warm" : ""}\n`);
  writeFileSync(observationsPath, JSON.stringify({ runner: "blender-script-runner-v1", blenderVersion: "5.2.2", script: { fake: true, arguments: request.arguments } }));
  return { status: 0, stdout: "", stderr: "" };
}

if (path.basename(script) === "warm_runner.py") {
  const [port, token] = args;
  const socket = connect(Number(port), "127.0.0.1");
  socket.write(`${JSON.stringify({ protocol: "asset-tooling-warm-blender-v1", token, pid: process.pid, blender: "5.2.2" })}\n`);
  let buffered = "", chain = Promise.resolve();
  socket.on("data", (chunk) => {
    buffered += chunk.toString("utf8");
    for (let newline = buffered.indexOf("\n"); newline >= 0; newline = buffered.indexOf("\n")) {
      const request = JSON.parse(buffered.slice(0, newline));
      buffered = buffered.slice(newline + 1);
      chain = chain.then(async () => {
        if (sha256(readFileSync(request.runner)) !== request.runnerSha256) throw new Error("runner changed");
        const result = await emulate(request.arguments, request.cwd, true);
        socket.write(`${JSON.stringify({ id: request.id, ...result, seconds: 0 })}\n`);
      });
    }
  });
  socket.on("close", () => process.exit(0));
} else {
  const result = await emulate(args, process.cwd(), false);
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exit(result.status);
}
