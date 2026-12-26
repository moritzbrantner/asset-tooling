// A preview session for Geometry Nodes groups (docs/geometry-nodes.md#a-preview-session): Blenders that stay open and
// keep a family's node trees built, so a changed value is answered from the trees instead of building them again.
//
// An ordinary run (`runGeometryNodeGroup`) builds the core's blocks and the group's family for every request, which is
// nearly all of its time: Town House took 32.1 s to build and 0.05 s to evaluate on 2026-12-25. A session builds a
// family once and then runs requests on it:
//
// - `GeometryPreviewSession.run` takes `runGeometryNodeGroup`'s request, makes its checks (the request's shape, the
//   values against the interface, each input's geometry kind, materials, the output kinds) and writes the same
//   `<output>.glb` and `<output>.geometry.json`. For the same request the bytes are the ordinary run's
//   (test/blender/recipes/geometry-preview.test.ts).
// - A preview is disposable (Decision 7.1.4): no generation-cache entry and no receipt. Its result says `preview: true`
//   and it writes `geometry-nodes.preview.json` beside its outputs. It refuses a directory that holds a run's receipts.
// - One Blender per family (adapters/blender/geometry_nodes_preview.py), so a request runs in the ordinary run's state:
//   a factory-startup Blender holding the core's blocks and one family. What a request creates is removed after it.
// - A Blender is kept for the digests of what it built (runner, interchange, core, family). An edited file has another
//   digest: the next request starts another Blender and builds again, so nothing stale is shown.
// - Requests for a family take turns. `signal` gives up a request: a waiting one at once; a running one for its
//   caller at once, while Blender finishes it. If it runs on for as long as the trees took to build, its Blender is
//   replaced instead, since waiting longer would cost more than building again.
// - A world mesh source or a mesh operation runs through another runner: the session runs it as an ordinary step
//   (cache and receipt included) and its result says `preview: false`.
//
// This module only reads src/geometry-nodes.ts, which two kits' builds import: a change there republishes them. The
// few helpers that file does not export (reading an input, parsing a bundle, naming and writing an output) are
// repeated here for that reason, and the byte comparison in the test holds them to it.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { blenderExecutable } from "./blender-script-backend.js";
import { canonicalJson, stablePrettyJson } from "./canonical.js";
import {
  checkGeometryInputKind, checkGeometryMaterials, checkGeometryOutputKind, checkNoObjectSpaceNormals,
  GEOMETRY_NODES_BUNDLE_SCHEMA, GEOMETRY_SIDECAR_SCHEMA, geometryInputContent, geometryMaterials, geometryNodesCacheKey,
  geometryNodesIdentity, geometryNodesSources, listGeometryNodeGroups, normalizeGeometryNodeValues,
  parseGeometryNodesRequest, parseGeometrySidecar, runGeometryNodeGroup,
  type GeometryInput, type GeometryNodeGroup, type GeometryNodesIdentity, type GeometryNodesOutputFile,
  type GeometryNodesRequest, type GeometryNodesRunResult, type GeometryOutputSummary, type GeometrySidecar,
} from "./geometry-nodes.js";
import { sha256Bytes } from "./hash.js";
import { MESH_OPERATIONS, MESH_OPERATIONS_FAMILY } from "./mesh-operations.js";
import { worldSourceNames } from "./world-sources.js";

export const GEOMETRY_PREVIEW_PROTOCOL = "asset-tooling-geometry-preview-v1";
export const GEOMETRY_PREVIEW_SCHEMA = "geometry-nodes-preview-v1";
/** The file a preview writes beside its outputs, where a run writes its receipts. */
export const GEOMETRY_PREVIEW_FILE = "geometry-nodes.preview.json";
/** A run's receipts. A preview refuses a directory that holds one: its outputs would sit beside a receipt of other bytes. */
const RECEIPT_FILES = ["geometry-nodes.receipt.json", "generation.receipt.json"];
const PREVIEW_RUNNER = fileURLToPath(new URL("../adapters/blender/geometry_nodes_preview.py", import.meta.url));
const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
/** The ordinary launch's arguments before the script (src/blender-script-backend.ts). */
const LAUNCHER = ["--background", "--factory-startup", "--quiet", "--python-exit-code", "1", "--python"];
/** The environment an ordinary run's Blender gets (src/process-adapter.ts). */
const INHERITED_ENVIRONMENT = ["PATH", "Path", "PATHEXT", "SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR", "VIRTUAL_ENV"];
const RESERVED_ENVIRONMENT = { HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1", HF_HUB_DISABLE_TELEMETRY: "1", DO_NOT_TRACK: "1" };
/** The least a given-up run is left to finish, in seconds, when its family built faster than that. */
const LEAST_ABANDON_SECONDS = 2;

export type GeometryPreviewOptions = {
  /** The generation cache the listing (and an ordinary step) uses, as for `runGeometryNodeGroup`. */
  cacheDirectory?: string;
  /** Blenders kept, one per family; the one unused for longest is closed for a new family. Default 4. */
  families?: number;
  /** The Blender executable; `ASSET_TOOLING_BLENDER` (or `blender`) by default, as for a run. */
  executable?: string;
  /** Seconds a new Blender may take to connect. Default 120. */
  startTimeout?: number;
  /** Seconds a request may run before its Blender is replaced. Default 600. */
  runTimeout?: number;
  /** Seconds a given-up request may run on before its Blender is replaced. Default: what the family took to build. */
  abandonAfter?: number;
};

/** What a request is doing, for a caller that shows it. */
export type GeometryPreviewPhase =
  /** The family's trees are being built: the first request for it, or the first after an edit. `expectedSeconds` is what its last build took, when known. */
  | { phase: "building"; group: string; family: string; expectedSeconds: number | null }
  /** Blender is evaluating the group. */
  | { phase: "running"; group: string; family: string }
  /** The group runs as an ordinary step. */
  | { phase: "ordinary"; group: string; reason: string };

export type GeometryPreviewRunOptions = {
  /** Where the outputs are written (absolute). */
  outputDirectory: string;
  /** Relative geometry paths resolve against this absolute directory; without it they are rejected. */
  baseDirectory?: string;
  /** Gives the request up: see the module comment. */
  signal?: AbortSignal;
  onPhase?: (phase: GeometryPreviewPhase) => void;
};

export type GeometryPreviewResult = {
  group: string;
  family: string;
  blenderVersion: string;
  /** The cache key the ordinary run of this request has: an unchanged request has an unchanged key. */
  cacheKey: string;
  outputs: GeometryNodesRunResult["outputs"];
  /** Wall-clock seconds for the whole request. */
  seconds: number;
} & (
  | {
    /** Made by the session: no cache entry, no receipt. */
    preview: true;
    /** Whether this request built the family's trees, and the seconds that took. */
    built: boolean;
    buildSeconds: number;
    /**
     * Where the request's seconds went. `prepare`: the checks and reading the inputs, here. `wait`: for its Blender (the
     * build, and requests before it). `read`, `evaluate`, `write`: in Blender, reading the inputs, evaluating the group,
     * writing the outputs. `finish`: the rest (Blender removing what it made, checking and writing the outputs here).
     */
    timing: { prepare: number; wait: number; read: number; evaluate: number; write: number; finish: number };
    /** `geometry-nodes.preview.json`, which names the outputs as a preview's. */
    marker: GeometryNodesOutputFile;
  }
  | {
    /** Made by `runGeometryNodeGroup`, with its cache entry and receipts; `reason` says why. */
    preview: false;
    reason: string;
    cache: "hit" | "miss";
    receipt: GeometryNodesOutputFile;
    generationReceipt: GeometryNodesOutputFile;
  }
);

type Json = Record<string, unknown>;
type Sources = Awaited<ReturnType<typeof geometryNodesSources>>;
type BuildReply = { seconds: number; nodes: number; dataBlocks: number };
type RunReply = { read: number; evaluate: number; write: number; removed: number; dataBlocks: number };

function abortError(message: string) {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

/** A promise that rejects when `signal` aborts, and a way to stop listening. */
function aborted(signal: AbortSignal | undefined, message: string) {
  let stop = () => {};
  const promise = new Promise<never>((_resolve, reject) => {
    if (!signal) {
      return;
    }
    const abort = () => reject(abortError(message));
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
    stop = () => signal.removeEventListener("abort", abort);
  });
  promise.catch(() => {});
  return { promise, stop };
}

/** The Blender was gone before it took the request (replaced, or closed for another family): another one can take it. */
class BlenderGone extends Error {}

/** One Blender holding one family's trees. */
class FamilyBlender {
  readonly token = randomBytes(24).toString("hex");
  readonly child: ChildProcess;
  /** Resolves once the trees are built; rejects when the process could not start or build. */
  readonly ready: Promise<BuildReply>;
  /** Resolves once the process is gone. */
  readonly exited: Promise<void>;
  state: "starting" | "building" | "ready" = "starting";
  dead = false;
  /** Requests running or waiting. */
  queued = 0;
  runs = 0;
  lastUsed = performance.now();
  build: BuildReply | undefined;
  dataBlocks = 0;
  /** The last of what Blender itself printed, for a crash's error. */
  #tail = "";
  #socket: Socket | undefined;
  #pending: { id: number; resolve: (reply: Json) => void; reject: (error: Error) => void } | undefined;
  #nextId = 1;
  #turn: Promise<void>;
  #connected!: (blender: string) => void;
  #failed!: (error: Error) => void;

  constructor(
    executable: string, port: number, readonly family: string, readonly key: string,
    build: Json, blenderVersion: string, startTimeout: number, private readonly onExit: (gone: FamilyBlender) => void,
  ) {
    const connected = new Promise<string>((resolve, reject) => {
      this.#connected = resolve;
      this.#failed = reject;
    });
    const environment: Record<string, string> = {};
    for (const name of INHERITED_ENVIRONMENT) {
      if (process.env[name] !== undefined) {
        environment[name] = process.env[name];
      }
    }
    this.child = spawn(executable, [...LAUNCHER, PREVIEW_RUNNER, "--", String(port), this.token], {
      cwd: os.tmpdir(), env: { ...environment, ...RESERVED_ENVIRONMENT }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
    });
    const keep = (chunk: Buffer) => {
      this.#tail = (this.#tail + chunk.toString("utf8")).slice(-8192);
    };
    this.child.stdout!.on("data", keep);
    this.child.stderr!.on("data", keep);
    this.exited = new Promise((resolve) => {
      this.child.once("exit", () => resolve());
      this.child.once("error", () => resolve());
    });
    this.child.on("error", (error) => this.#die(error));
    this.child.on("exit", (code, signal) => this.#die(new Error(`the preview Blender exited (${signal ?? `exit code ${code}`})${this.#printed()}`)));
    const timer = setTimeout(() => this.#socket || this.kill(`the preview Blender did not connect within ${startTimeout} s`), startTimeout * 1000);
    this.ready = (async () => {
      const blender = await connected.finally(() => clearTimeout(timer));
      if (blender !== blenderVersion) {
        throw new Error(`Blender ${blender} does not match declared blenderVersion ${blenderVersion}`);
      }
      this.state = "building";
      const reply = await this.#send({ op: "build", ...build });
      this.build = { seconds: Number(reply.seconds), nodes: Number(reply.nodes), dataBlocks: Number(reply.dataBlocks) };
      this.dataBlocks = this.build.dataBlocks;
      this.state = "ready";
      return this.build;
    })();
    // A Blender that cannot build is of no use to a later request either.
    this.ready.catch((error: unknown) => this.kill(error instanceof Error ? error.message : String(error)));
    this.#turn = this.ready.then(() => {}, () => {});
  }

  #printed() {
    const text = this.#tail.trim();
    return text ? `: ${text.slice(-2000)}` : "";
  }

  attach(socket: Socket, blender: string) {
    this.#socket = socket;
    let buffered = "";
    socket.on("data", (chunk) => {
      buffered += chunk.toString("utf8");
      for (let newline = buffered.indexOf("\n"); newline >= 0; newline = buffered.indexOf("\n")) {
        const line = buffered.slice(0, newline);
        buffered = buffered.slice(newline + 1);
        if (line.trim()) {
          this.#reply(line);
        }
      }
    });
    const closed = () => {
      if (!this.dead) {
        // The process is ending: let its exit report the cause, unless it lingers.
        const timer = setTimeout(() => this.#die(new Error(`the preview Blender closed its connection${this.#printed()}`)), 1000);
        this.child.once("exit", () => clearTimeout(timer));
      }
    };
    socket.on("close", closed);
    socket.on("error", closed);
    this.#connected(blender);
  }

  #reply(line: string) {
    const pending = this.#pending;
    let reply: Json;
    try {
      reply = JSON.parse(line) as Json;
    } catch {
      this.#die(new Error(`the preview Blender sent a line that is not JSON: ${line.slice(0, 200)}`));
      return;
    }
    if (!pending || reply.id !== pending.id) {
      this.#die(new Error(`the preview Blender answered request ${String(reply.id)}, not ${pending?.id ?? "none"}`));
      return;
    }
    this.#pending = undefined;
    if (reply.ok === true) {
      pending.resolve(reply);
    } else {
      pending.reject(new Error(typeof reply.error === "string" ? reply.error : "the preview Blender sent a malformed reply"));
    }
  }

  #send(request: Json): Promise<Json> {
    return new Promise((resolve, reject) => {
      if (this.dead || !this.#socket) {
        reject(new Error("the preview Blender is not running"));
        return;
      }
      const id = this.#nextId;
      this.#nextId += 1;
      this.#pending = { id, resolve, reject };
      this.#socket.write(`${JSON.stringify({ id, ...request })}\n`);
    });
  }

  /**
   * Run one request when its turn comes. `hooks.started` is called when Blender takes it, `hooks.collect` reads what it
   * wrote, and `hooks.done` is called once Blender is through with it (or never took it), which for a given-up request
   * is later than this promise's rejection.
   */
  async run<T>(
    request: Json, limits: { signal?: AbortSignal; runTimeout: number; abandonAfter?: number },
    hooks: { started: () => void; collect: () => Promise<T>; done: () => void },
  ): Promise<RunReply & { collected: T }> {
    const previous = this.#turn;
    let release!: () => void;
    this.#turn = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gaveUp = aborted(limits.signal, "the preview request was given up");
    this.queued += 1;
    const finish = () => {
      this.queued -= 1;
      this.lastUsed = performance.now();
      hooks.done();
      release();
    };
    try {
      await Promise.race([previous, gaveUp.promise]);
      await this.ready;
      if (this.dead) {
        throw new BlenderGone();
      }
    } catch (error) {
      gaveUp.stop();
      // It never ran: those behind it still wait for the one before it.
      void previous.then(finish);
      throw error;
    }
    hooks.started();
    const work = this.#send({ op: "run", ...request }).then(async (reply) => {
      this.runs += 1;
      this.dataBlocks = Number(reply.dataBlocks);
      if (limits.signal?.aborted) {
        throw abortError("the preview request was given up");
      }
      // Collected before `done`, which removes what Blender wrote.
      return {
        read: Number(reply.readSeconds), evaluate: Number(reply.evaluateSeconds), write: Number(reply.writeSeconds),
        removed: Number(reply.removed), dataBlocks: this.dataBlocks, collected: await hooks.collect(),
      };
    });
    const timeout = setTimeout(() => this.kill(`a preview request ran longer than ${limits.runTimeout} s`), limits.runTimeout * 1000);
    let abandon: ReturnType<typeof setTimeout> | undefined;
    let through = false;
    void work.catch(() => {}).then(() => {
      through = true;
      clearTimeout(timeout);
      clearTimeout(abandon);
      finish();
    });
    try {
      return await Promise.race([work, gaveUp.promise]);
    } catch (error) {
      if (limits.signal?.aborted && !this.dead && !through) {
        // Blender cannot stop an evaluation. Building again costs what the build took: wait that long, then replace it.
        const patience = limits.abandonAfter ?? Math.max(this.build?.seconds ?? 0, LEAST_ABANDON_SECONDS);
        abandon = setTimeout(() => this.kill(`a given-up preview request ran on for ${patience} s`), patience * 1000);
      }
      throw error;
    } finally {
      gaveUp.stop();
    }
  }

  #die(error: Error) {
    if (this.dead) {
      return;
    }
    this.dead = true;
    this.#failed(error);
    this.#pending?.reject(error);
    this.#pending = undefined;
    this.#socket?.destroy();
    if (this.child.exitCode === null && this.child.signalCode === null) {
      this.child.kill("SIGKILL");
    }
    this.onExit(this);
  }

  kill(reason: string) {
    this.#die(new Error(reason));
  }
}

// ---------------------------------------------------------------------------------------------------------------
// What src/geometry-nodes.ts does around a run without exporting it (see the module comment).

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function slug(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "output";
}

async function writeIfChanged(file: string, bytes: Uint8Array) {
  const current = await readFile(file).catch(() => undefined);
  if (current && Buffer.compare(current, Buffer.from(bytes)) === 0) {
    return;
  }
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, bytes);
}

async function readGeometry(socket: string, files: GeometryInput, base: string | undefined) {
  const resolve = (file: string) => {
    if (path.isAbsolute(file)) {
      return file;
    }
    if (!base) {
      throw new Error(`geometry '${socket}': the relative path '${file}' needs a baseDirectory`);
    }
    return path.resolve(base, file);
  };
  const glb = new Uint8Array(await readFile(resolve(files.glb)));
  if (glb.length < 12 || new TextDecoder().decode(glb.subarray(0, 4)) !== "glTF") {
    throw new Error(`geometry '${socket}': ${files.glb} is not a GLB`);
  }
  const glbPrint = { sha256: sha256Bytes(glb), byteLength: glb.length };
  if (files.sidecar === undefined) {
    return { glb, glbPrint, sidecar: null, sidecarPrint: null, parsed: null };
  }
  const sidecar = new Uint8Array(await readFile(resolve(files.sidecar)));
  let parsed: GeometrySidecar;
  try {
    parsed = parseGeometrySidecar(JSON.parse(new TextDecoder().decode(sidecar)), `geometry '${socket}' sidecar`);
  } catch (error) {
    throw new Error(`geometry '${socket}': ${files.sidecar} is not a valid sidecar: ${(error as Error).message}`);
  }
  if (parsed.glb.sha256 !== glbPrint.sha256 || parsed.glb.byteLength !== glbPrint.byteLength) {
    throw new Error(`geometry '${socket}': the sidecar ${files.sidecar} belongs to another GLB (its SHA-256 differs from ${files.glb})`);
  }
  return { glb, glbPrint, sidecar, sidecarPrint: { sha256: sha256Bytes(sidecar), byteLength: sidecar.length }, parsed };
}

function parseBundle(value: unknown, group: GeometryNodeGroup) {
  if (!isObject(value) || value.schema !== GEOMETRY_NODES_BUNDLE_SCHEMA || value.group !== group.name || !Array.isArray(value.outputs)) {
    throw new Error("the runner returned an invalid bundle");
  }
  const outputs = value.outputs as Array<{ socket: string; glb: string; sidecar: string }>;
  const names = outputs.map((entry) => (isObject(entry) ? entry.socket : undefined));
  if (canonicalJson(names as string[]) !== canonicalJson(group.outputs.map((socket) => socket.name))) {
    throw new Error(`the runner returned outputs ${names.join(", ")}, the group declares ${group.outputs.map((socket) => socket.name).join(", ")}`);
  }
  return outputs.map((output) => ({
    socket: output.socket, glb: new Uint8Array(Buffer.from(output.glb, "base64")), sidecar: new Uint8Array(Buffer.from(output.sidecar, "base64")),
  }));
}

/** Check every output as a run does (its sidecar, that the sidecar pins its GLB, its declared kind), then write them. */
async function writeOutputs(group: GeometryNodeGroup, bundle: ReturnType<typeof parseBundle>, out: string) {
  const used = new Set<string>();
  const checked = bundle.map((output) => {
    const base = slug(output.socket);
    if (used.has(base)) {
      throw new Error(`two outputs of '${group.name}' write ${base}.glb`);
    }
    used.add(base);
    const sidecar = parseGeometrySidecar(JSON.parse(new TextDecoder().decode(output.sidecar)), `output '${output.socket}' sidecar`);
    if (sidecar.schema !== GEOMETRY_SIDECAR_SCHEMA) {
      throw new Error(`output '${output.socket}': its sidecar is not ${GEOMETRY_SIDECAR_SCHEMA}`);
    }
    if (sidecar.glb.sha256 !== sha256Bytes(output.glb) || sidecar.socket !== output.socket) {
      throw new Error(`output '${output.socket}': its sidecar does not pin its GLB`);
    }
    const declared = group.outputs.find((socket) => socket.name === output.socket)!;
    checkGeometryOutputKind(group.name, declared, sidecar);
    if (declared.type === "MATERIAL") {
      checkGeometryInputKind(group.name, declared, geometryInputContent(output.glb, sidecar, `output '${output.socket}'`));
    }
    return { output, base, sidecar };
  });
  const written: GeometryNodesRunResult["outputs"] = {};
  const recorded: Record<string, unknown> = {};
  for (const { output, base, sidecar } of checked) {
    const summary: GeometryOutputSummary = {
      mesh: sidecar.mesh && { points: sidecar.mesh.points, faces: sidecar.mesh.faces, triangles: sidecar.mesh.triangles },
      instances: sidecar.instances && { count: sidecar.instances.count },
      pointCloud: sidecar.pointCloud && { count: sidecar.pointCloud.count },
      curves: sidecar.curves && { count: sidecar.curves.count, points: sidecar.curves.pointCount },
    };
    const glb = { path: `${base}.glb`, sha256: sha256Bytes(output.glb), byteLength: output.glb.length };
    const side = { path: `${base}.geometry.json`, sha256: sha256Bytes(output.sidecar), byteLength: output.sidecar.length };
    await writeIfChanged(path.join(out, glb.path), output.glb);
    await writeIfChanged(path.join(out, side.path), output.sidecar);
    recorded[output.socket] = { glb, sidecar: side, summary };
    written[output.socket] = { glb: { ...glb, path: path.join(out, glb.path) }, sidecar: { ...side, path: path.join(out, side.path) }, summary };
  }
  return { written, recorded };
}

// ---------------------------------------------------------------------------------------------------------------

/** The digest a kept Blender answers for: everything it loaded and built with. */
function familyKey(sources: Sources, family: string, executable: string, runner: string, blenderVersion: string) {
  return sha256Bytes(canonicalJson({
    executable, blenderVersion, previewRunner: runner, runner: sources.runner.sha256, interchange: sources.interchange.sha256,
    core: sources.core.sha256, family, module: sources.families[family]!.sha256,
  }));
}

export class GeometryPreviewSession {
  readonly executable: string;
  readonly size: number;
  readonly #options: GeometryPreviewOptions;
  #server: Server | undefined;
  #listening: Promise<void> | undefined;
  #port = 0;
  /** The Blender that answers for each family. */
  #families = new Map<string, FamilyBlender>();
  /** Every process not yet gone, the replaced ones included: `close` waits for them. */
  #processes = new Set<FamilyBlender>();
  #closed = false;
  /** What each family's last build took, in seconds, by family: this session's and, with a cache directory, earlier ones'. */
  #buildSeconds: Promise<Record<string, number>> | undefined;
  readonly counts = { started: 0, built: 0, runs: 0, replaced: 0, ordinary: 0 };

  constructor(options: GeometryPreviewOptions = {}) {
    this.#options = options;
    this.executable = options.executable ?? blenderExecutable();
    this.size = options.families ?? 4;
    if (!Number.isInteger(this.size) || this.size < 1) {
      throw new Error("a preview session keeps at least one family");
    }
    if (options.cacheDirectory !== undefined && !path.isAbsolute(options.cacheDirectory)) {
      throw new Error("cacheDirectory must be an absolute path");
    }
  }

  /** When this process exits without closing the session, its Blenders go with it. */
  readonly #atExit = () => {
    for (const blender of this.#processes) {
      blender.child.kill("SIGKILL");
    }
  };

  async #listen() {
    const server = createServer((socket) => this.#handshake(socket));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    this.#server = server;
    this.#port = (server.address() as { port: number }).port;
    process.once("exit", this.#atExit);
  }

  /** A connection is a Blender's only if its first line carries that Blender's token; anything else is dropped. */
  #handshake(socket: Socket) {
    let buffered = "";
    const onData = (chunk: Buffer) => {
      buffered += chunk.toString("utf8");
      const newline = buffered.indexOf("\n");
      if (newline < 0) {
        if (buffered.length > 4096) {
          socket.destroy();
        }
        return;
      }
      socket.off("data", onData);
      let hello: Json;
      try {
        hello = JSON.parse(buffered.slice(0, newline)) as Json;
      } catch {
        socket.destroy();
        return;
      }
      const blender = [...this.#processes].find((candidate) => candidate.state === "starting" && !candidate.dead && candidate.token === hello.token);
      if (hello.protocol !== GEOMETRY_PREVIEW_PROTOCOL || !blender || typeof hello.blender !== "string") {
        socket.destroy();
        return;
      }
      blender.attach(socket, hello.blender);
    };
    socket.on("data", onData);
    socket.on("error", () => socket.destroy());
  }

  #estimatesFile() {
    return this.#options.cacheDirectory === undefined ? undefined : path.join(this.#options.cacheDirectory, "geometry-preview", "build-seconds.json");
  }

  #estimates() {
    this.#buildSeconds ??= (async () => {
      const file = this.#estimatesFile();
      const kept: unknown = file ? await readFile(file, "utf8").then((text) => JSON.parse(text) as unknown, () => undefined) : undefined;
      return isObject(kept) ? Object.fromEntries(Object.entries(kept).filter((entry): entry is [string, number] => typeof entry[1] === "number")) : {};
    })();
    return this.#buildSeconds;
  }

  async #remember(family: string, seconds: number) {
    const estimates = await this.#estimates();
    estimates[family] = seconds;
    const file = this.#estimatesFile();
    if (file) {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, stablePrettyJson(estimates));
    }
  }

  /** The Blender that holds `family` as `sources` has it, started (and another retired) as needed. */
  async #blender(family: string, sources: Sources, blenderVersion: string): Promise<{ blender: FamilyBlender; started: boolean }> {
    await (this.#listening ??= this.#listen());
    if (this.#closed) {
      throw new Error("the preview session is closed");
    }
    const runner = sha256Bytes(await readFile(PREVIEW_RUNNER));
    const key = familyKey(sources, family, this.executable, runner, blenderVersion);
    const current = this.#families.get(family);
    if (current && !current.dead && current.key === key) {
      return { blender: current, started: false };
    }
    if (current && !current.dead) {
      // The library changed: what the old Blender holds is stale for every request from now on.
      current.kill("the library changed");
      this.counts.replaced += 1;
    }
    const idle = [...this.#families.values()].filter((candidate) => candidate.queued === 0 && candidate.state === "ready").sort((a, b) => a.lastUsed - b.lastUsed);
    while (this.#families.size >= this.size && idle.length) {
      idle.shift()!.kill("closed for another family");
    }
    const module = sources.families[family]!;
    const absolute = (source: { path: string; sha256: string }) => ({ path: path.join(ROOT, source.path), sha256: source.sha256 });
    const build = {
      family,
      sources: { script: absolute(sources.runner), interchange: absolute(sources.interchange), core: absolute(sources.core), [`family.${family}`]: absolute(module) },
    };
    const blender = new FamilyBlender(this.executable, this.#port, family, key, build, blenderVersion, this.#options.startTimeout ?? 120, (gone) => {
      if (this.#families.get(gone.family) === gone) {
        this.#families.delete(gone.family);
      }
    });
    this.counts.started += 1;
    this.#families.set(family, blender);
    this.#processes.add(blender);
    void blender.exited.then(() => this.#processes.delete(blender));
    void blender.ready.then(async (built) => {
      this.counts.built += 1;
      await this.#remember(family, built.seconds);
    }).catch(() => {});
    return { blender, started: true };
  }

  async #ordinary(request: GeometryNodesRequest, options: GeometryPreviewRunOptions, started: number): Promise<GeometryPreviewResult> {
    const world = worldSourceNames.includes(request.group);
    const operation = !world && MESH_OPERATIONS.some((candidate) => candidate.name === request.group);
    const reason = `${request.group} is ${world ? "a world mesh source" : "a mesh operation"}, which runs through its own runner: it ran as an ordinary step`;
    if (world || operation) {
      options.onPhase?.({ phase: "ordinary", group: request.group, reason });
    }
    // A name that is no group at all is refused here, by the ordinary run's own message.
    const run = await runGeometryNodeGroup(request, {
      outputDirectory: options.outputDirectory,
      ...(options.baseDirectory === undefined ? {} : { baseDirectory: options.baseDirectory }),
      ...(this.#options.cacheDirectory === undefined ? {} : { cacheDirectory: this.#options.cacheDirectory }),
    });
    this.counts.ordinary += 1;
    return {
      preview: false, reason, group: run.group, family: world ? "world" : MESH_OPERATIONS_FAMILY, blenderVersion: run.blenderVersion,
      cacheKey: run.cacheKey, outputs: run.outputs, cache: run.cache, receipt: run.receipt, generationReceipt: run.generationReceipt,
      seconds: (performance.now() - started) / 1000,
    };
  }

  #listingOptions(request: GeometryNodesRequest) {
    return {
      ...(this.#options.cacheDirectory === undefined ? {} : { cacheDirectory: this.#options.cacheDirectory }),
      ...(request.blenderVersion === undefined ? {} : { blenderVersion: request.blenderVersion }),
    };
  }

  /**
   * Run one group as `runGeometryNodeGroup` would, from the family's kept trees: the same checks, the same
   * `<output>.glb` and `<output>.geometry.json` in `outputDirectory`, and `geometry-nodes.preview.json` instead of the
   * receipts. A rejected request writes nothing.
   */
  async run(request: GeometryNodesRequest, options: GeometryPreviewRunOptions): Promise<GeometryPreviewResult> {
    const started = performance.now();
    const parsed = parseGeometryNodesRequest(request);
    if (!path.isAbsolute(options.outputDirectory)) {
      throw new Error("outputDirectory must be an absolute path");
    }
    if (options.baseDirectory !== undefined && !path.isAbsolute(options.baseDirectory)) {
      throw new Error("baseDirectory must be an absolute path");
    }
    if (this.#closed) {
      throw new Error("the preview session is closed");
    }
    if (options.signal?.aborted) {
      throw abortError("the preview request was given up");
    }
    const listing = await listGeometryNodeGroups(this.#listingOptions(parsed));
    const group = listing.groups.find((candidate) => candidate.name === parsed.group);
    if (!group) {
      // Another runner's group, or no group at all: the ordinary run knows which, and says so.
      return this.#ordinary(parsed, options, started);
    }
    const { values, geometry: sockets } = normalizeGeometryNodeValues(group, parsed);
    const sources = await geometryNodesSources();
    const digest = sources.digests.families[group.family];
    if (digest !== group.digest) {
      throw new Error(`the library changed while '${group.name}' was being prepared; run it again`);
    }
    for (const file of RECEIPT_FILES) {
      if (await stat(path.join(options.outputDirectory, file)).then(() => true, () => false)) {
        throw new Error(`${options.outputDirectory} holds a run's ${file}; a preview is written to a directory of its own`);
      }
    }

    const identityGeometry: GeometryNodesIdentity["geometry"] = {};
    const files: Record<string, Uint8Array> = {};
    const inputs: Record<string, string> = {};
    const geometry: Record<string, { glb: string; sidecar: string | null }> = {};
    for (const [index, socket] of sockets.entries()) {
      const given = parsed.geometry?.[socket];
      if (given === undefined || given === null) {
        identityGeometry[socket] = null;
        continue;
      }
      const read = await readGeometry(socket, given, options.baseDirectory);
      checkGeometryInputKind(group.name, group.inputs.find((candidate) => candidate.name === socket)!,
        geometryInputContent(read.glb, read.parsed, `geometry '${socket}': ${given.glb}`));
      checkNoObjectSpaceNormals(group.name, socket, read.glb);
      checkGeometryMaterials(socket, geometryMaterials(read.glb, `geometry '${socket}'`), listing.groups);
      identityGeometry[socket] = { glb: read.glbPrint, sidecar: read.sidecarPrint };
      // The ordinary run's file names and input names: the runner reads the inputs by them.
      files[`geometry/${index}.glb`] = read.glb;
      inputs[`geometry.${index}.glb`] = `geometry/${index}.glb`;
      geometry[socket] = { glb: `geometry.${index}.glb`, sidecar: null };
      if (read.sidecar) {
        files[`geometry/${index}.geometry.json`] = read.sidecar;
        inputs[`geometry.${index}.sidecar`] = `geometry/${index}.geometry.json`;
        geometry[socket].sidecar = `geometry.${index}.sidecar`;
      }
    }
    const blenderVersion = listing.blenderVersion;
    const identity = geometryNodesIdentity({
      library: { id: listing.library.id, version: listing.library.version, family: group.family, sha256: digest },
      runner: { sha256: sources.runner.sha256 }, interchange: { sha256: sources.interchange.sha256 },
      group: group.name, values, geometry: identityGeometry, blenderVersion,
    });
    const cacheKey = geometryNodesCacheKey(identity);

    let bundle: ReturnType<typeof parseBundle>;
    let reply: RunReply & { collected: string };
    let builds = false;
    const prepared = performance.now();
    let taken = prepared;
    let blender: FamilyBlender;
    for (let attempt = 1; ; attempt += 1) {
      // A request given up while it was prepared takes no Blender: it would start one for nobody, and the next
      // request would then find that one already there and not say that it was built.
      if (options.signal?.aborted) {
        throw abortError("the preview request was given up");
      }
      const acquired = await this.#blender(group.family, sources, blenderVersion);
      blender = acquired.blender;
      builds ||= acquired.started;
      if (blender.state !== "ready") {
        const expected = (await this.#estimates())[group.family];
        options.onPhase?.({ phase: "building", group: group.name, family: group.family, expectedSeconds: expected ?? null });
      }
      try {
        reply = await this.#ask(blender, group, { inputs, arguments: { schemaVersion: 1, mode: "run", families: [group.family], group: group.name, digest, values, geometry } }, files, {
          ...options,
          onPhase: (phase) => {
            taken = performance.now();
            options.onPhase?.(phase);
          },
        });
        break;
      } catch (error) {
        // Its Blender was replaced while it waited: the family's new one takes it.
        if (!(error instanceof BlenderGone) || attempt === 3) {
          if (error instanceof Error && error.name === "AbortError") {
            throw error;
          }
          throw new Error(`previewing '${group.name}': ${error instanceof Error ? error.message : String(error)}`, { cause: error });
        }
      }
    }
    try {
      bundle = parseBundle(JSON.parse(reply.collected), group);
    } catch (error) {
      throw new Error(`previewing '${group.name}': ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    if (options.signal?.aborted) {
      throw abortError("the preview request was given up");
    }
    this.counts.runs += 1;
    const { written, recorded } = await writeOutputs(group, bundle, options.outputDirectory);
    const marker = new TextEncoder().encode(stablePrettyJson({
      schema: GEOMETRY_PREVIEW_SCHEMA,
      preview: true,
      note: "A preview: made from kept node trees, with no receipt and no cache entry. Run the group for a verified output.",
      cacheKey, identity, outputs: recorded,
    }));
    await writeIfChanged(path.join(options.outputDirectory, GEOMETRY_PREVIEW_FILE), marker);
    const built = await blender.ready;
    return {
      preview: true, group: group.name, family: group.family, blenderVersion, cacheKey, outputs: written,
      built: builds, buildSeconds: builds ? built.seconds : 0,
      timing: {
        prepare: (prepared - started) / 1000, wait: (taken - prepared) / 1000, read: reply.read, evaluate: reply.evaluate, write: reply.write,
        finish: Math.max(0, (performance.now() - taken) / 1000 - reply.read - reply.evaluate - reply.write),
      },
      marker: { path: path.join(options.outputDirectory, GEOMETRY_PREVIEW_FILE), sha256: sha256Bytes(marker), byteLength: marker.length },
      seconds: (performance.now() - started) / 1000,
    };
  }

  /** One request on one Blender, in a working directory laid out as the ordinary run's: its input files by its names. */
  async #ask(blender: FamilyBlender, group: GeometryNodeGroup, request: Json, files: Record<string, Uint8Array>, options: GeometryPreviewRunOptions) {
    const workspace = await mkdtemp(path.join(os.tmpdir(), "geometry-preview-"));
    try {
      for (const [file, bytes] of Object.entries(files)) {
        await mkdir(path.dirname(path.join(workspace, file)), { recursive: true });
        await writeFile(path.join(workspace, file), bytes);
      }
    } catch (error) {
      await rm(workspace, { recursive: true, force: true });
      throw error;
    }
    return blender.run({ cwd: workspace, output: path.join(workspace, "bundle.json"), ...request }, {
      ...(options.signal ? { signal: options.signal } : {}), runTimeout: this.#options.runTimeout ?? 600,
      ...(this.#options.abandonAfter === undefined ? {} : { abandonAfter: this.#options.abandonAfter }),
    }, {
      started: () => options.onPhase?.({ phase: "running", group: group.name, family: group.family }),
      collect: () => readFile(path.join(workspace, "bundle.json"), "utf8"),
      // Blender reads the workspace until it is through, which for a given-up request is after this call threw.
      done: () => void rm(workspace, { recursive: true, force: true }).catch(() => {}),
    });
  }

  /** The families held, and what the session did so far. `dataBlocks` is what a family's Blender holds between requests. */
  status() {
    return {
      families: [...this.#families.values()].map((blender) => ({
        family: blender.family, state: blender.state, queued: blender.queued, runs: blender.runs,
        buildSeconds: blender.build?.seconds ?? null, nodes: blender.build?.nodes ?? null, dataBlocks: blender.dataBlocks, pid: blender.child.pid ?? null,
      })),
      ...this.counts,
    };
  }

  /** Stop every Blender; resolves once they are gone. A request in flight fails. */
  async close() {
    this.#closed = true;
    await this.#listening?.catch(() => {});
    for (const blender of this.#processes) {
      blender.kill("the preview session was closed");
    }
    await Promise.all([...this.#processes].map((blender) => blender.exited));
    process.off("exit", this.#atExit);
    const server = this.#server;
    if (server) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
  }
}

/** Open a preview session. Its Blenders start with the first request that needs them and stay until `close`. */
export function openGeometryPreview(options: GeometryPreviewOptions = {}) {
  return new GeometryPreviewSession(options);
}
