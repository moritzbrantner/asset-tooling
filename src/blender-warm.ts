// A warm Blender for the recipe server (#1067, docs/recipe-server.md): the configured Blender kept running, executing
// external.blender.script@1 runs on request instead of starting `blender --background --factory-startup` for each
// one, with the cold backend as the authority.
//
// - `WarmBlender` keeps a few Blender processes (adapters/blender/warm_runner.py) connected to a localhost socket. Each
//   request runs adapters/blender/script_runner.py, the cold backend's own runner, in a Blender restored to its
//   --factory-startup state, with the cold launch's arguments, working directory and environment. The runner's bytes
//   are checked per request, and the recipe and its inputs by the runner against the spec, so an edited recipe is
//   always what runs. A cancelled run kills its process, which is replaced.
// - `installWarmBlender` makes the external.blender.script@1 backend run on it: its id, version, cache sources and
//   environment components stay the backend's, so a warm run has the cold run's generation-cache key and receipt, and
//   goes through generateAsset, the generation cache and the component builds unchanged. The backend module itself is
//   not edited, so no kit's cache key moves.
// - A run's output must be the cold run's, byte for byte. The first run of each recipe version (`recipeUnit`: its Python
//   files' SHA-256 and the component or group it runs) in a session also runs cold and compares the output and the
//   observations: identical, that recipe runs warm from then on; different (or the warm run failed), it runs cold from
//   then on and every run says why. `COLD_ONLY` names recipes that always run cold. With `verdictDirectory`, an
//   identical result is kept for later sessions on the same Blender; a different one is checked again.
// - `withWarmBlender` is the session a library caller wraps its steps in: Blender starts with the first one that needs
//   it and is gone when the call returns, fails or its process exits (docs/geometry-nodes.md#a-warm-blender).
// - Every Blender run inside `withBlenderSteps` is reported (warm, cold or checked, its seconds and any reason).
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer, type Server, type Socket } from "node:net";
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { BLENDER_SCRIPT_BACKEND, blenderExecutable } from "./blender-script-backend.js";
import { canonicalJson } from "./canonical.js";
import type { CanonicalJsonObject } from "./operations.js";
import { sha256Bytes } from "./hash.js";
import type { AssetSpecDocument } from "./schema.js";

export const WARM_BLENDER_PROTOCOL = "asset-tooling-warm-blender-v1";
const WARM_RUNNER = fileURLToPath(new URL("../adapters/blender/warm_runner.py", import.meta.url));
/** The cold backend's runner (src/blender-script-backend.ts runs the same file). */
const SCRIPT_RUNNER = fileURLToPath(new URL("../adapters/blender/script_runner.py", import.meta.url));
/** The cold launch's arguments before the runner (src/blender-script-backend.ts). */
const LAUNCHER = ["--background", "--factory-startup", "--quiet", "--python-exit-code", "1", "--python"];
const RESERVED_ENVIRONMENT = { HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1", HF_HUB_DISABLE_TELEMETRY: "1", DO_NOT_TRACK: "1" };
const INHERITED_ENVIRONMENT = ["PATH", "Path", "PATHEXT", "SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR", "VIRTUAL_ENV"];

/**
 * Recipes that always run cold, by script file name, with the reason the recipe server reports. Each needs a test that
 * shows why (test/blender/recipe-server). Empty: every recipe checked so far is byte-identical warm.
 */
export const COLD_ONLY: Readonly<Record<string, string>> = {};

/** The process environment a cold run gets (src/process-adapter.ts): the search path, the temporary directory, offline flags. */
function adapterEnvironment(): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const name of INHERITED_ENVIRONMENT) if (process.env[name] !== undefined) environment[name] = process.env[name]!;
  return { ...environment, ...RESERVED_ENVIRONMENT };
}

function abortError(message: string) {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

/** What one warm run printed and returned: the runner's exit status, as a cold process's would be. */
export interface WarmRunResult { status: number; stdout: string; stderr: string; seconds: number }

type Pending = { id: number; resolve: (result: WarmRunResult) => void; reject: (error: Error) => void };

/** One Blender process of the pool. */
class Worker {
  readonly token = randomBytes(24).toString("hex");
  readonly child: ChildProcess;
  socket?: Socket;
  ready: Promise<void>;
  /** Resolves once the process is gone (or never started). */
  readonly exited: Promise<void>;
  busy = false;
  dead = false;
  runs = 0;
  pending: Pending | undefined;
  /** The last of what Blender itself printed (C-level messages the runner cannot capture), for a crash's error. */
  tail = "";
  #onReady!: () => void;
  #onFail!: (error: Error) => void;

  constructor(readonly executable: string, port: number, readonly signature: string, private readonly onExit: (worker: Worker, error: Error) => void) {
    this.ready = new Promise((resolve, reject) => { this.#onReady = resolve; this.#onFail = reject; });
    this.ready.catch(() => {});
    this.child = spawn(executable, [...LAUNCHER, WARM_RUNNER, "--", String(port), this.token], {
      cwd: os.tmpdir(), env: adapterEnvironment(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
    });
    const keep = (chunk: Buffer) => { this.tail = (this.tail + chunk.toString("utf8")).slice(-8192); };
    this.child.stdout!.on("data", keep);
    this.child.stderr!.on("data", keep);
    this.exited = new Promise((resolve) => { this.child.once("exit", () => resolve()); this.child.once("error", () => resolve()); });
    this.child.on("error", (error) => this.#die(error));
    this.child.on("exit", (code, signal) => this.#die(new Error(`warm Blender exited (${signal ?? `exit code ${code}`})${this.tail.trim() ? `: ${this.tail.trim().slice(-2000)}` : ""}`)));
  }

  attach(socket: Socket) {
    this.socket = socket;
    let buffered = "";
    socket.on("data", (chunk) => {
      buffered += chunk.toString("utf8");
      for (let newline = buffered.indexOf("\n"); newline >= 0; newline = buffered.indexOf("\n")) {
        const line = buffered.slice(0, newline);
        buffered = buffered.slice(newline + 1);
        if (line.trim()) this.#reply(line);
      }
    });
    // A closed connection means the process is ending: let its exit (and exit code) report it, unless it lingers.
    const closed = () => {
      if (this.dead) return;
      const timer = setTimeout(() => this.#die(new Error(`warm Blender closed its connection${this.tail.trim() ? `: ${this.tail.trim().slice(-2000)}` : ""}`)), 1000);
      this.child.once("exit", () => clearTimeout(timer));
    };
    socket.on("close", closed);
    socket.on("error", closed);
    this.#onReady();
  }

  #reply(line: string) {
    const pending = this.pending;
    let reply: { id?: unknown; status?: unknown; stdout?: unknown; stderr?: unknown; seconds?: unknown };
    try { reply = JSON.parse(line); } catch { return this.#die(new Error(`warm Blender sent a line that is not JSON: ${line.slice(0, 200)}`)); }
    if (!pending || reply.id !== pending.id) return this.#die(new Error(`warm Blender answered request ${String(reply.id)}, not ${pending?.id ?? "none"}`));
    this.pending = undefined;
    if (typeof reply.status !== "number" || typeof reply.stdout !== "string" || typeof reply.stderr !== "string") return pending.reject(new Error("warm Blender sent a malformed reply"));
    pending.resolve({ status: reply.status, stdout: reply.stdout, stderr: reply.stderr, seconds: Number(reply.seconds ?? 0) });
  }

  send(request: CanonicalJsonObject & { id: number }): Promise<WarmRunResult> {
    return new Promise((resolve, reject) => {
      if (this.dead || !this.socket) return reject(new Error("warm Blender is not running"));
      this.pending = { id: request.id, resolve, reject };
      this.socket.write(`${JSON.stringify(request)}\n`);
    });
  }

  #die(error: Error) {
    if (this.dead) return;
    this.dead = true;
    this.#onFail(error);
    this.pending?.reject(error);
    this.pending = undefined;
    this.socket?.destroy();
    if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill("SIGKILL");
    this.onExit(this, error);
  }

  kill() { this.#die(new Error("warm Blender was stopped")); }
}

export interface WarmBlenderOptions {
  /** Blender processes kept running; a cancelled run's is replaced, so a second keeps the next run warm. Default 2. */
  workers?: number;
  /** The Blender executable; `ASSET_TOOLING_BLENDER` (or `blender`) by default, as for a cold run. */
  executable?: string;
  /** Replace a process after this many runs, so nothing it accumulates outlives a session. Default 200. */
  recycleAfter?: number;
  /** Seconds a new process may take to connect. Default 120. */
  startTimeout?: number;
}

/** A pool of warm Blender processes running external.blender.script@1's runner on request. */
export class WarmBlender {
  readonly executable: string;
  readonly size: number;
  readonly recycleAfter: number;
  readonly startTimeout: number;
  #server?: Server;
  #listening: Promise<void> | undefined;
  #port = 0;
  #workers = new Set<Worker>();
  /** Every process not yet gone, the killed ones included: `close` waits for them. */
  #running = new Set<Promise<void>>();
  #waiting: (() => void)[] = [];
  #nextId = 1;
  #closed = false;
  #probe: { key: string; components: Promise<CanonicalJsonObject[]> } | undefined;
  #startFailures: { count: number; error: Error | undefined } = { count: 0, error: undefined };
  readonly counts = { started: 0, runs: 0, killed: 0 };

  constructor(options: WarmBlenderOptions = {}) {
    this.executable = options.executable ?? blenderExecutable();
    // The wrapper takes the machine's GPU lease for each Blender. A warm one would hold it for the whole session, and
    // the cold runs it is compared with would wait for it without end.
    if (path.basename(this.executable) === "blender-heavy.sh") {
      throw new Error(`a warm Blender cannot run through ${this.executable}: set ASSET_TOOLING_BLENDER to Blender itself, and put the whole command under \`heavy\`, or \`heavy --gpu\` when a step bakes or renders`);
    }
    this.size = options.workers ?? 2;
    this.recycleAfter = options.recycleAfter ?? 200;
    this.startTimeout = options.startTimeout ?? 120;
    if (!Number.isInteger(this.size) || this.size < 1) throw new Error("a warm Blender needs at least one worker");
  }

  /** When this process exits without closing the pool, its Blenders go with it. */
  readonly #atExit = () => { for (const worker of this.#workers) worker.child.kill("SIGKILL"); };

  async #listen() {
    const server = createServer((socket) => this.#handshake(socket));
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", () => resolve()); });
    this.#server = server;
    this.#port = (server.address() as { port: number }).port;
    process.once("exit", this.#atExit);
  }

  /** Start the processes and resolve once one is connected. Optional: without it the first run starts them. */
  async start(): Promise<this> {
    await (this.#listening ??= this.#listen());
    const signature = await this.#signature();
    const first = Array.from({ length: this.size }, () => this.#spawn(signature));
    try {
      await Promise.any(first.map((worker) => worker.ready)).catch(async () => { await first[0]!.ready; });
    } catch (error) {
      await this.close();
      throw new Error(`the warm Blender could not start (${this.executable}): ${error instanceof Error ? error.message : String(error)}`);
    }
    return this;
  }

  /** The localhost port the processes connect to. */
  get port() { return this.#port; }

  /** Identity of what a process runs: the executable and the warm runner. A change retires the processes started before it. */
  async #signature() {
    const executable = path.isAbsolute(this.executable) ? await stat(this.executable).then((s) => `${s.ino}:${s.size}:${s.mtimeMs}`, () => "unknown") : "path";
    return `${this.executable}|${executable}|${sha256Bytes(await readFile(WARM_RUNNER))}`;
  }

  #spawn(signature: string) {
    const worker = new Worker(this.executable, this.#port, signature, (gone, error) => {
      this.#workers.delete(gone);
      // A process that never connected failed to start; three in a row and runs fail instead of starting more.
      if (!gone.socket) this.#startFailures = { count: this.#startFailures.count + 1, error };
      this.#wake();
    });
    this.counts.started += 1;
    this.#workers.add(worker);
    this.#running.add(worker.exited);
    void worker.exited.then(() => this.#running.delete(worker.exited));
    const timer = setTimeout(() => worker.dead || worker.socket || worker.kill(), this.startTimeout * 1000);
    worker.ready.finally(() => clearTimeout(timer)).catch(() => {});
    return worker;
  }

  /** A connection is a worker's only if its first line carries that worker's token; anything else is dropped. */
  #handshake(socket: Socket) {
    let buffered = "";
    const onData = (chunk: Buffer) => {
      buffered += chunk.toString("utf8");
      const newline = buffered.indexOf("\n");
      if (newline < 0) { if (buffered.length > 4096) socket.destroy(); return; }
      socket.off("data", onData);
      let hello: { protocol?: unknown; token?: unknown };
      try { hello = JSON.parse(buffered.slice(0, newline)); } catch { return socket.destroy(); }
      const worker = [...this.#workers].find((candidate) => !candidate.socket && candidate.token === hello.token);
      if (hello.protocol !== WARM_BLENDER_PROTOCOL || !worker) return socket.destroy();
      worker.attach(socket);
      this.#startFailures = { count: 0, error: undefined };
      this.#wake();
    };
    socket.on("data", onData);
    socket.on("error", () => socket.destroy());
  }

  #wake() { for (const wake of this.#waiting.splice(0)) wake(); }

  /** An idle, connected worker of the current signature, starting replacements up to the pool's size. */
  async #acquire(signal?: AbortSignal): Promise<Worker> {
    for (;;) {
      if (this.#closed) throw new Error("the warm Blender is closed");
      if (signal?.aborted) throw abortError("cancelled before the warm Blender started the run");
      if (this.#startFailures.count >= 3) throw new Error(`the warm Blender could not start: ${this.#startFailures.error?.message ?? "no process connected"}`);
      const signature = await this.#signature();
      for (const worker of this.#workers) if (worker.signature !== signature && !worker.busy) { worker.kill(); this.counts.killed += 1; }
      while ([...this.#workers].filter((worker) => worker.signature === signature).length < this.size) this.#spawn(signature);
      const idle = [...this.#workers].find((worker) => worker.socket && !worker.busy && !worker.dead && worker.signature === signature);
      if (idle) { idle.busy = true; return idle; }
      await new Promise<void>((resolve) => {
        this.#waiting.push(resolve);
        signal?.addEventListener("abort", () => resolve(), { once: true });
        // A worker that fails to start wakes nobody; look again shortly.
        setTimeout(resolve, 250);
      });
    }
  }

  /**
   * Run the runner with `args` (`["probe"]` or `["generate", request, output, observations]`) in `cwd`, as a cold
   * launch would. An abort kills the process running it (it is replaced) and rejects with an AbortError.
   */
  async run(args: string[], cwd: string, signal?: AbortSignal): Promise<WarmRunResult> {
    // Finish file I/O before marking a worker busy. There must be no I/O
    // gap between claiming the worker and attaching its cancellation handler.
    const runner = await readFile(SCRIPT_RUNNER);
    if (this.#closed) throw new Error("the warm Blender is closed");
    await (this.#listening ??= this.#listen());
    const worker = await this.#acquire(signal);
    const abort = () => { worker.kill(); this.counts.killed += 1; };
    signal?.addEventListener("abort", abort, { once: true });
    try {
      if (signal?.aborted) throw abortError("cancelled before the warm Blender started the run");
      const result = await worker.send({ id: this.#nextId++, cwd, runner: SCRIPT_RUNNER, runnerSha256: sha256Bytes(runner), arguments: args });
      this.counts.runs += 1;
      worker.runs += 1;
      return result;
    } catch (error) {
      if (signal?.aborted) throw abortError("cancelled: the warm Blender running it was stopped");
      throw error;
    } finally {
      signal?.removeEventListener("abort", abort);
      worker.busy = false;
      if (worker.runs >= this.recycleAfter) worker.kill();
      this.#wake();
    }
  }

  /**
   * The runner's probe (its own hash, Blender's version and executable hash, Python's version), as the cold backend's
   * environment components. Computed once per runner and executable, since it describes them and not a run. Callers share
   * it, so one caller's abort ends only its own wait.
   */
  async probe(signal?: AbortSignal): Promise<CanonicalJsonObject[]> {
    const key = `${await this.#signature()}|${sha256Bytes(await readFile(SCRIPT_RUNNER))}`;
    if (this.#probe?.key !== key) {
      const components = this.run(["probe"], os.tmpdir()).then((result) => {
        if (result.status !== 0) throw new Error(`warm Blender probe failed with exit code ${result.status}: ${result.stderr.trim() || result.stdout.trim()}`);
        const parsed: unknown = JSON.parse(result.stdout);
        if (!Array.isArray(parsed) || parsed.some((component) => typeof component !== "object" || component === null || Array.isArray(component))) {
          throw new Error("warm Blender probe must return a JSON array of component objects");
        }
        return parsed as CanonicalJsonObject[];
      });
      components.catch(() => { if (this.#probe?.components === components) this.#probe = undefined; });
      this.#probe = { key, components };
    }
    const { components } = this.#probe;
    if (!signal) return components;
    let abort!: () => void;
    const aborted = new Promise<never>((_resolve, reject) => {
      abort = () => reject(abortError("cancelled while the warm Blender started"));
      if (signal.aborted) abort(); else signal.addEventListener("abort", abort, { once: true });
    });
    try { return await Promise.race([components, aborted]); } finally { signal.removeEventListener("abort", abort); }
  }

  /** Processes running and idle. */
  status() {
    const workers = [...this.#workers];
    return { workers: workers.length, ready: workers.filter((w) => w.socket && !w.dead).length, busy: workers.filter((w) => w.busy).length, ...this.counts };
  }

  /** Stop every process; resolves once they are gone. */
  async close() {
    this.#closed = true;
    await this.#listening?.catch(() => {});
    for (const worker of this.#workers) worker.kill();
    this.#wake();
    await Promise.all(this.#running);
    process.off("exit", this.#atExit);
    await new Promise<void>((resolve) => (this.#server ? this.#server.close(() => resolve()) : resolve()));
  }
}

// ---------------------------------------------------------------------------------------------------- the backend

type Generated = { bytes: Uint8Array; observations: CanonicalJsonObject };
type ColdBackend = Pick<typeof BLENDER_SCRIPT_BACKEND, "generate" | "environmentComponents">;

/** How one Blender run of a recipe was satisfied. */
export interface BlenderStep {
  /** The spec's asset id. */
  asset: string;
  /** The recipe: its script's file name, and its `component` argument for a component recipe. */
  recipe: string;
  /** warm: on the warm Blender; cold: a cold launch (see `reason`); checked: both, and their outputs were identical. */
  mode: "warm" | "cold" | "checked";
  seconds: number;
  reason?: string;
}
const steps = new AsyncLocalStorage<{ signal?: AbortSignal; steps: BlenderStep[] }>();

/** Run `body`, adding every Blender run it makes to `into` (also when it fails); `signal` cancels a warm run in flight. */
export function withBlenderSteps<T>(into: BlenderStep[], signal: AbortSignal | undefined, body: () => Promise<T>): Promise<T> {
  return steps.run({ ...(signal ? { signal } : {}), steps: into }, body);
}

/** The request the cold backend writes for a document (src/blender-script-backend.ts's generate), field for field. */
export function blenderScriptRequest(document: AssetSpecDocument) {
  const validated = BLENDER_SCRIPT_BACKEND.validate(document);
  const inputs: Record<string, string> = {};
  for (const [name, artifact] of Object.entries(document.spec.inputs)) if (name !== "script") inputs[name] = artifact.path;
  return {
    blenderVersion: validated.blenderVersion, scriptPath: validated.script.path, scriptSha256: validated.script.sha256,
    arguments: validated.arguments, inputArtifacts: document.spec.inputs, inputs,
  };
}

/** The cold backend's output file name for a spec's output path. */
function outputName(outputPath: string) {
  const extension = path.posix.extname(outputPath);
  return /^\.[A-Za-z0-9]+$/.test(extension) ? `output${extension}` : "output.bin";
}

/**
 * The recipe a run belongs to, for the warm check: its script and the Python modules it declares, by SHA-256, and which
 * of its jobs runs (a component recipe's `component`, a Geometry Nodes or mesh operation's `group`, else its `mode`).
 */
export function recipeUnit(document: AssetSpecDocument) {
  const { inputs, parameters } = document.spec;
  const { component, group, mode } = (parameters.arguments ?? {}) as Record<string, unknown>;
  const job = [component, group, mode].find((value) => typeof value === "string");
  const name = path.posix.basename(inputs.script!.path), suffix = job === undefined ? "" : `#${job as string}`;
  const modules = Object.entries(inputs).filter(([input, file]) => input !== "script" && file.path.endsWith(".py")).map(([input, file]) => [input, file.sha256]);
  return { name, key: `${inputs.script!.sha256}${modules.length ? `+${sha256Bytes(canonicalJson(Object.fromEntries(modules)))}` : ""}${suffix}`, label: `${name}${suffix}` };
}

export interface WarmBackendOptions {
  /** first (default): check each recipe version's first run against a cold run; always: every run; off: trust warm. */
  check?: "first" | "always" | "off";
  /**
   * With `first`: keep every recipe version found identical in this directory (absolute), so later sessions on the same
   * Blender run it warm without checking again. A version that differed is never kept: each session checks it anew.
   */
  verdictDirectory?: string;
}

/** Recipes' warm verdicts this session: by recipe unit key, warm (checked identical) or cold with the reason. */
export type WarmVerdicts = Map<string, { recipe: string; verdict: "warm" } | { recipe: string; verdict: "cold"; reason: string }>;

/**
 * external.blender.script@1's generate and environment components on a warm Blender, with `cold` (the backend's own)
 * as the authority: see the module comment.
 */
export function warmBlenderBackend(warm: WarmBlender, cold: ColdBackend, options: WarmBackendOptions = {}) {
  const check = options.check ?? "first";
  const verdicts: WarmVerdicts = new Map();

  /** Where a recipe version's kept verdict lives: it holds for one Blender, one cold runner and one warm runner. */
  async function verdictFile(unit: ReturnType<typeof recipeUnit>, signal?: AbortSignal) {
    if (!options.verdictDirectory || check !== "first") return undefined;
    const identity = { unit: unit.key, environment: await warm.probe(signal), warmRunner: sha256Bytes(await readFile(WARM_RUNNER)) };
    return path.join(options.verdictDirectory, `${sha256Bytes(canonicalJson(identity))}.json`);
  }

  async function runWarm(document: AssetSpecDocument, signal?: AbortSignal): Promise<Generated> {
    const directory = await mkdtemp(path.join(os.tmpdir(), "asset-tooling-adapter-"));
    try {
      const request = blenderScriptRequest(document);
      const requestPath = path.join(directory, "request.json"), outputPath = path.join(directory, outputName(document.spec.output.path));
      const observationsPath = path.join(directory, "observations.json");
      await writeFile(requestPath, `${canonicalJson(request as never)}\n`, "utf8");
      const result = await warm.run(["generate", requestPath, outputPath, observationsPath], document.root, signal);
      if (result.status !== 0) throw new Error(`process adapter failed with exit code ${result.status}: ${result.stderr.trim() || result.stdout.trim()}`);
      const bytes = await readFile(outputPath);
      let observations: unknown;
      try { observations = JSON.parse(await readFile(observationsPath, "utf8")); } catch (error) {
        throw new Error(`process adapter did not emit valid observations JSON: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (typeof observations !== "object" || observations === null || Array.isArray(observations)) throw new Error("process adapter observations must be a JSON object");
      return { bytes, observations: observations as CanonicalJsonObject };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  const runCold = (document: AssetSpecDocument) => cold.generate.call(BLENDER_SCRIPT_BACKEND, document) as Promise<Generated>;

  async function generate(document: AssetSpecDocument): Promise<Generated> {
    const context = steps.getStore();
    const unit = recipeUnit(document);
    const started = performance.now();
    const record = (mode: BlenderStep["mode"], reason?: string) => context?.steps.push({
      asset: document.spec.assetId, recipe: unit.label, mode, seconds: Math.round((performance.now() - started) / 10) / 100, ...(reason ? { reason } : {}),
    });
    if (context?.signal?.aborted) throw abortError("cancelled before the Blender run started");
    const kept = COLD_ONLY[unit.name] ? undefined : await verdictFile(unit, context?.signal);
    if (kept && !verdicts.has(unit.key) && await stat(kept).then(() => true, () => false)) verdicts.set(unit.key, { recipe: unit.label, verdict: "warm" });
    const known = verdicts.get(unit.key);
    const coldReason = COLD_ONLY[unit.name] ?? (known?.verdict === "cold" ? known.reason : undefined);
    if (coldReason) {
      const result = await runCold(document);
      record("cold", coldReason);
      return result;
    }
    if (check === "off" || (check === "first" && known?.verdict === "warm")) {
      const result = await runWarm(document, context?.signal);
      record("warm");
      return result;
    }
    // Check: the cold run is the authority, so it is what this run returns either way.
    const [warmRun, coldRun] = await Promise.allSettled([runWarm(document, context?.signal), runCold(document)]);
    if (coldRun.status === "rejected") throw coldRun.reason;
    let reason: string | undefined;
    if (warmRun.status === "rejected") reason = `the warm run failed: ${warmRun.reason instanceof Error ? warmRun.reason.message : String(warmRun.reason)}`;
    else if (Buffer.compare(Buffer.from(warmRun.value.bytes), Buffer.from(coldRun.value.bytes)) !== 0) {
      reason = `the warm output (${sha256Bytes(warmRun.value.bytes)}) differs from the cold output (${sha256Bytes(coldRun.value.bytes)})`;
    } else if (canonicalJson(warmRun.value.observations) !== canonicalJson(coldRun.value.observations)) reason = "the warm run's observations differ from the cold run's";
    if (context?.signal?.aborted) throw abortError("cancelled while the Blender run was checked");
    verdicts.set(unit.key, reason ? { recipe: unit.label, verdict: "cold", reason } : { recipe: unit.label, verdict: "warm" });
    if (kept && !reason) {
      await mkdir(path.dirname(kept), { recursive: true });
      const partial = `${kept}.${randomBytes(6).toString("hex")}`;
      await writeFile(partial, `${JSON.stringify({ recipe: unit.label, outputSha256: sha256Bytes(coldRun.value.bytes) })}\n`);
      await rename(partial, kept);
    }
    record(reason ? "cold" : "checked", reason);
    return coldRun.value;
  }

  async function environmentComponents(document: AssetSpecDocument) {
    const validated = BLENDER_SCRIPT_BACKEND.validate(document);
    // A recipe that runs cold probes cold, exactly as the backend does.
    if (COLD_ONLY[recipeUnit(document).name]) return cold.environmentComponents.call(BLENDER_SCRIPT_BACKEND, document);
    const components = await warm.probe(steps.getStore()?.signal);
    const blender = components.find((component) => component.id === "blender");
    if (!blender || blender.version !== validated.blenderVersion) {
      throw new Error(`Blender ${String(blender?.version ?? "(not found)")} does not match declared blenderVersion ${validated.blenderVersion}`);
    }
    return components;
  }

  return { generate, environmentComponents, verdicts, check };
}

let installed: (() => void) | undefined;

/**
 * Run external.blender.script@1 on `warm` in this process until the returned function restores the cold backend. The
 * backend keeps its identity (id, version, cache sources), so generation-cache keys and receipts are the cold ones.
 */
export function installWarmBlender(warm: WarmBlender, options: WarmBackendOptions = {}) {
  if (installed) throw new Error("a warm Blender is already installed in this process");
  const cold: ColdBackend = { generate: BLENDER_SCRIPT_BACKEND.generate, environmentComponents: BLENDER_SCRIPT_BACKEND.environmentComponents };
  const backend = warmBlenderBackend(warm, cold, options);
  BLENDER_SCRIPT_BACKEND.generate = backend.generate as typeof BLENDER_SCRIPT_BACKEND.generate;
  BLENDER_SCRIPT_BACKEND.environmentComponents = backend.environmentComponents as typeof BLENDER_SCRIPT_BACKEND.environmentComponents;
  const restore = () => {
    if (installed !== restore) return;
    BLENDER_SCRIPT_BACKEND.generate = cold.generate;
    BLENDER_SCRIPT_BACKEND.environmentComponents = cold.environmentComponents;
    installed = undefined;
  };
  installed = restore;
  return { restore, verdicts: backend.verdicts, check: backend.check };
}

export interface WarmSessionOptions extends WarmBackendOptions {
  /** Blender processes, 1 by default: steps that run side by side then take turns. */
  workers?: number;
  /** Cancels the steps: a warm run in flight is killed, a cold one (a check) finishes first. */
  signal?: AbortSignal;
  /** Receives every Blender run the steps make: warm, cold or checked, its seconds and why it ran cold. */
  steps?: BlenderStep[];
}

let session: { users: number; pool: WarmBlender; restore: () => void } | undefined;

/**
 * Run `body` with its external.blender.script@1 steps on one warm Blender, started by the first step that needs it and
 * stopped when `body` settles. Calls inside or beside another share its Blender and its `check`; a process that
 * installed its own warm Blender (the recipe server) keeps using that.
 */
export async function withWarmBlender<T>(body: () => Promise<T>, options: WarmSessionOptions = {}): Promise<T> {
  const { workers = 1, signal, steps: into, ...backend } = options;
  const run = () => (into || signal ? withBlenderSteps(into ?? [], signal, body) : body());
  if (installed && !session) return run();
  if (!session) {
    const pool = new WarmBlender({ workers });
    session = { users: 0, pool, restore: installWarmBlender(pool, backend).restore };
  }
  const own = session;
  own.users += 1;
  try {
    return await run();
  } finally {
    own.users -= 1;
    if (own.users === 0) {
      session = undefined;
      own.restore();
      await own.pool.close();
    }
  }
}
