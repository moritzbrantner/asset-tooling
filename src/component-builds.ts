// Partial regeneration (#139): a recipe declares its components (structure, secondary geometry, materials, placement)
// as asset operations in dependency order, each with only the parameters and seed groups it depends on, and builds them
// through runAssetOperation: the existing operation identity, object store and result cache. A component whose
// identity is unchanged is reused without running its executor; everything downstream of a changed one runs again. A
// caller may also preserve an accepted component by its recorded evidence: it is then neither run nor looked up, and a
// request that contradicts it fails before anything runs. No scheduler, cache or asset database of its own.
// Contract: docs/partial-regeneration.md.
import path from "node:path";
import { readdir } from "node:fs/promises";
import { runAssetOperation, verifyAssetObject, type AssetOperationRunRegistration } from "./asset-store.js";
import { canonicalJson } from "./canonical.js";
import { sha256Text } from "./hash.js";
import {
  createAssetOperationBuildIdentity, createAssetRef, type AssetOperationResult, type AssetPortMap, type AssetRef, type CanonicalJsonObject,
} from "./operations.js";

export const COMPONENT_BUILD_SCHEMA = "component-build-v1";
const TOKEN = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;

/** A stage input port: an earlier component's id, several of them (a list port), or a declared AssetRef. */
export type ComponentInput = string | readonly string[] | AssetRef;

/** One component: an asset operation over its own parameters (seed groups included) and its inputs. */
export interface ComponentStage {
  /** Stable component identity, a lowercase dotted token ("structure", "bark.lod0", "leaves.north"). */
  id: string;
  registration: AssetOperationRunRegistration;
  parameters: CanonicalJsonObject;
  inputs?: Record<string, ComponentInput>;
  /** The output port holding the component; "output" by default. */
  output?: string;
  /** Geometry elements (vertices, cards, pixels) an execution generated, from its result. */
  elements?(result: AssetOperationResult): number;
}

/** What produced a component: the operation build identity it ran under and the AssetRef it gave. */
export interface ComponentEvidence {
  operation: { id: string; version: string };
  implementation: CanonicalJsonObject;
  parameters: CanonicalJsonObject;
  inputs: AssetPortMap;
  output: AssetRef;
}

/** The canonical record of a build: every component's evidence. Cold, partial and restarted builds give the same record. */
export interface ComponentBuildRecord {
  schema: typeof COMPONENT_BUILD_SCHEMA;
  recipe: string;
  components: Record<string, ComponentEvidence>;
}

/** How one stage was satisfied in this build. Observations of the execution, not part of the canonical record. */
export interface ComponentStageReport {
  id: string;
  /** executed: its executor ran; reused: the operation result cache returned it; preserved: the caller's evidence. */
  status: "executed" | "reused" | "preserved";
  output: AssetRef;
  /** Elements the executor generated (0 unless executed). */
  elements: number;
  /** Bytes of output objects this stage added to the object store (0 when they were already there). */
  bytesWritten: number;
  /** The operation's observations: this execution's, or the recorded execution's when reused; none when preserved. */
  observations: CanonicalJsonObject;
}

export interface ComponentBuild {
  record: ComponentBuildRecord;
  outputs: Record<string, AssetRef>;
  stages: ComponentStageReport[];
  totals: { executed: number; reused: number; preserved: number; elements: number; bytesWritten: number };
}

export interface ComponentBuildOptions {
  /** Accepted components to keep: their evidence from an earlier build's record. */
  preserve?: Record<string, ComponentEvidence>;
  signal?: AbortSignal;
  /** The shared cache directory runAssetOperation keeps result entries in (docs/cache.md#shared-cache-directory). */
  cacheDirectory?: string;
}

/**
 * A component's sub-seed (#139): derived from its named seed group's seed, the recipe and its generation-semantics
 * version, the component's stable id and the stream's name, never from enumeration order or a shared advancing stream.
 * An unsigned 32-bit integer.
 */
export function componentSeed({ recipe, version, group, seed, component, stream = "" }: {
  recipe: string; version: number | string; group: string; seed: number | string; component: string; stream?: string;
}): number {
  const digest = sha256Text(canonicalJson({ schema: "component-seed-v1", recipe, version: String(version), group, seed: String(seed), component, stream }));
  return Number.parseInt(digest.slice(0, 8), 16);
}

const same = (a: unknown, b: unknown) => canonicalJson(a as never) === canonicalJson(b as never);
const isRef = (value: ComponentInput): value is AssetRef => typeof value === "object" && !Array.isArray(value);
const portRefs = (value: AssetRef | AssetRef[] | undefined) => (value === undefined ? [] : Array.isArray(value) ? value : [value]).map(createAssetRef);

function validateStages(stages: readonly ComponentStage[]) {
  const seen = new Set<string>();
  for (const stage of stages) {
    if (typeof stage.id !== "string" || !TOKEN.test(stage.id)) throw new Error(`component id '${String(stage.id)}' must be a lowercase dotted token`);
    if (seen.has(stage.id)) throw new Error(`duplicate component '${stage.id}'`);
    for (const [port, input] of Object.entries(stage.inputs ?? {})) {
      if (isRef(input)) continue;
      for (const upstream of typeof input === "string" ? [input] : input) {
        if (!seen.has(upstream)) throw new Error(`component '${stage.id}' input '${port}' names '${upstream}', which is not an earlier component`);
      }
    }
    seen.add(stage.id);
  }
}

/** Why `evidence` cannot stand for `stage` in this build, or null when it can. Upstream components must be preserved too. */
function preserveBlocker(stage: ComponentStage, evidence: ComponentEvidence, preserve: Record<string, ComponentEvidence>): string | null {
  const descriptor = stage.registration.descriptor;
  if (evidence.operation?.id !== descriptor.id || evidence.operation?.version !== descriptor.version) return `it was produced by ${evidence.operation?.id}@${evidence.operation?.version}, not ${descriptor.id}@${descriptor.version}`;
  if (!same(evidence.parameters, stage.parameters)) {
    const keys = [...new Set([...Object.keys(evidence.parameters ?? {}), ...Object.keys(stage.parameters)])].filter((k) => !same(evidence.parameters?.[k], stage.parameters[k]));
    return `this build changes its parameters (${keys.sort().join(", ")})`;
  }
  for (const [name, input] of Object.entries(stage.inputs ?? {})) {
    // The operation build identity includes the entire AssetRef, not just its object bytes.
    const recorded = portRefs(evidence.inputs?.[name] as AssetRef | AssetRef[] | undefined);
    if (isRef(input)) {
      if (!same(recorded, [createAssetRef(input)])) return `its input '${name}' was another object or asset reference`;
      continue;
    }
    const upstream = typeof input === "string" ? [input] : [...input];
    const missing = upstream.filter((id) => !preserve[id]);
    if (missing.length) return `its input '${name}' comes from ${missing.join(", ")}, which this build would not preserve`;
    if (!same(recorded, upstream.map((id) => createAssetRef(preserve[id]!.output)))) return `its input '${name}' was built from other ${upstream.join(", ")} objects or asset references`;
  }
  if (Object.keys(evidence.inputs ?? {}).some((name) => !Object.hasOwn(stage.inputs ?? {}, name))) return "it was built from inputs this component no longer takes";
  return null;
}

async function storedObjects(root: string): Promise<Set<string>> {
  const base = path.join(root, ".asset-tooling/objects/v1/sha256"), names = new Set<string>();
  let prefixes: string[];
  try { prefixes = await readdir(base); } catch { return names; }
  for (const prefix of prefixes) {
    try { for (const name of await readdir(path.join(base, prefix))) names.add(name); } catch { /* not a directory */ }
  }
  return names;
}

function throwIfAborted(signal: AbortSignal | undefined, message: string) {
  if (!signal?.aborted) return;
  const error = new Error(message);
  error.name = "AbortError";
  throw error;
}

/**
 * Build `stages` (in dependency order) under the object store `root`. Every preservation is checked before any stage
 * runs: the evidence must name this stage's operation and exactly its parameters, its upstream components must be
 * preserved too (and be the objects it was built from), and its output must verify in the store. A preserved component
 * is not run and not looked up; the rest run through runAssetOperation, so a cached, verified result is reused and a
 * corrupt entry or object fails closed. A cancelled build throws an AbortError between or inside stages; stages that
 * finished keep their cache entries, so a restart reuses them.
 */
export async function buildComponents(root: string, recipe: string, stages: readonly ComponentStage[], options: ComponentBuildOptions = {}): Promise<ComponentBuild> {
  if (typeof root !== "string" || !path.isAbsolute(root)) throw new Error("component build root must be an absolute path");
  if (!TOKEN.test(recipe)) throw new Error("component build recipe must be a lowercase dotted token");
  validateStages(stages);
  const preserve = options.preserve ?? {};
  for (const id of Object.keys(preserve)) {
    const stage = stages.find((candidate) => candidate.id === id);
    if (!stage) throw new Error(`cannot preserve unknown component '${id}'`);
    const blocker = preserveBlocker(stage, preserve[id]!, preserve);
    if (blocker) throw new Error(`cannot preserve component '${id}': ${blocker}`);
    try {
      await verifyAssetObject(root, createAssetRef(preserve[id]!.output));
    } catch (error) {
      throw new Error(`cannot preserve component '${id}': its object does not verify (${error instanceof Error ? error.message : String(error)})`);
    }
  }
  throwIfAborted(options.signal, "cancelled before the component build started; nothing ran");

  const before = await storedObjects(root);
  const outputs: Record<string, AssetRef> = {}, components: Record<string, ComponentEvidence> = {}, reports: ComponentStageReport[] = [];
  for (const stage of stages) {
    throwIfAborted(options.signal, `cancelled before component '${stage.id}'; the components before it are kept`);
    const inputs: AssetPortMap = {};
    for (const [port, input] of Object.entries(stage.inputs ?? {})) {
      inputs[port] = isRef(input) ? input : typeof input === "string" ? outputs[input]! : input.map((id) => outputs[id]!);
    }
    const kept = preserve[stage.id];
    if (kept) {
      outputs[stage.id] = createAssetRef(kept.output);
      components[stage.id] = structuredClone(kept);
      reports.push({ id: stage.id, status: "preserved", output: outputs[stage.id]!, elements: 0, bytesWritten: 0, observations: {} });
      continue;
    }
    const run = await runAssetOperation(root, stage.registration, { parameters: stage.parameters, inputs }, {
      ...(options.signal ? { signal: options.signal } : {}), ...(options.cacheDirectory ? { cacheDirectory: options.cacheDirectory } : {}),
    });
    const output = run.result.outputs[stage.output ?? "output"];
    if (!output || Array.isArray(output)) throw new Error(`component '${stage.id}' has no single '${stage.output ?? "output"}' output`);
    outputs[stage.id] = output;
    const identity = createAssetOperationBuildIdentity({ operation: stage.registration.descriptor, implementation: stage.registration.implementation, parameters: stage.parameters, inputs });
    components[stage.id] = { operation: identity.operation, implementation: identity.implementation, parameters: identity.parameters, inputs: identity.inputs, output };
    const fresh = before.has(output.sha256) ? 0 : output.byteLength;
    before.add(output.sha256);
    reports.push({
      id: stage.id, status: run.status === "miss" ? "executed" : "reused", output,
      elements: run.status === "miss" && stage.elements ? stage.elements(run.result) : 0, bytesWritten: fresh, observations: run.result.observations,
    });
  }
  const count = (status: ComponentStageReport["status"]) => reports.filter((report) => report.status === status).length;
  return {
    record: { schema: COMPONENT_BUILD_SCHEMA, recipe, components }, outputs, stages: reports,
    totals: {
      executed: count("executed"), reused: count("reused"), preserved: count("preserved"),
      elements: reports.reduce((sum, report) => sum + report.elements, 0), bytesWritten: reports.reduce((sum, report) => sum + report.bytesWritten, 0),
    },
  };
}

/** The ids of a build's stages with `status`, in build order. */
export const stagesWith = (build: ComponentBuild, status: ComponentStageReport["status"]) => build.stages.filter((stage) => stage.status === status).map((stage) => stage.id);
