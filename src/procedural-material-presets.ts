// Inherited material presets (#878): a preset may extend another preset of the library and list only what it changes.
// Contract: docs/procedural-materials.md#inherited-presets.
//
// A derived preset names its parent by id and pins the parent's effective preset by SHA-256, so a later edit of the
// parent (or of a family default the parent relies on) fails closed instead of silently changing every child. Its
// `overrides` hold exactly the values it changes: seed, size, metres per tile and individual generator parameters. The
// resolved, effective preset is an ordinary `procedural-material-preset-v1` preset with the child's id: the generator,
// the layers and every hash see only that, so turning a complete preset into a derived one with the same effective
// values keeps its identity and bytes. Missing parents, self-references, cycles, chains deeper than
// MAX_PRESET_INHERITANCE, stale pins, family changes, unknown or redundant overrides and an empty override set fail.
//
// The module is pure (the SHA-256 is the browser crypto shim's synchronous one), so the CLI and Material Studio resolve
// presets identically.
import { canonicalJson } from "./canonical.ts";
import { sha256 } from "./browser/node-crypto-shim.ts";
import {
  MATERIAL_FAMILY_SPECS, MaterialPresetError, PROCEDURAL_MATERIAL_PRESET_SCHEMA, PROCEDURAL_MATERIALS_VERSION, normalizeMaterialPreset,
  type MaterialPreset, type ParamValue,
} from "./procedural-materials.ts";

/** Longest chain of parents a preset may have. */
export const MAX_PRESET_INHERITANCE = 8;
const PRESET_ID = /^[a-z0-9][a-z0-9.-]{0,63}$/;
const SHA256 = /^[0-9a-f]{64}$/;

/** A parent preset: its id and the SHA-256 of its effective preset's canonical JSON when the child was written. */
export interface PresetPin { id: string; sha256: string }
/** The values a derived preset changes. Every key is optional; at least one must differ from the parent. */
export interface PresetOverrides { seed?: number; size?: number; metresPerTile?: number; turn?: number; params?: Record<string, ParamValue> }
export interface DerivedPresetDocument {
  schema: typeof PROCEDURAL_MATERIAL_PRESET_SCHEMA;
  id: string;
  label?: string;
  extends: PresetPin;
  overrides: PresetOverrides;
}

/**
 * Where an effective value comes from: this preset's own override, a value set by an ancestor (`from`, the preset that
 * set it), a value the root preset sets, or the family default of the generator version.
 */
export type ValueSource =
  | { source: "override" }
  | { source: "inherited"; from: string }
  | { source: "preset" }
  | { source: "default"; generatorVersion: number };

export interface ResolvedPreset {
  /** The effective preset: what the generator, layers and hashes use. */
  preset: MaterialPreset;
  /** SHA-256 of the effective preset's canonical JSON (the CLI's `presetSha256`). */
  sha256: string;
  /** The parent pin, for a derived preset. */
  extends?: PresetPin;
  /** Every ancestor, nearest first. */
  chain: PresetPin[];
  /** This preset's own overrides, for a derived preset. */
  overrides?: PresetOverrides;
  /** The source of every value: `seed`, `size`, `metresPerTile`, `turn` and `params.<key>`. */
  sources: Record<string, ValueSource>;
}

/** Raw preset documents by id: the presets a derived preset may extend. */
export type PresetLibrary = ReadonlyMap<string, unknown>;

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
/** SHA-256 of a normalized preset's canonical JSON; equal to the CLI provenance's `presetSha256`. */
export const presetSha256 = (preset: MaterialPreset) => hex(sha256(new TextEncoder().encode(canonicalJson(preset))));
/** SHA-256 of any canonical JSON value, as the CLI's `recipeSha256`. */
export const canonicalSha256 = (value: unknown) => hex(sha256(new TextEncoder().encode(canonicalJson(value))));

/** The document extends another preset. */
export const isDerivedPreset = (raw: unknown): boolean => typeof raw === "object" && raw !== null && !Array.isArray(raw) && "extends" in raw;

const fail = (message: string, field?: string): never => { throw new MaterialPresetError(message, field); };
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const TOP_FIELDS = ["seed", "size", "metresPerTile", "turn"] as const;
/** A top-level value of a normalized preset; an absent `turn` is 0. */
const top = (preset: MaterialPreset, field: (typeof TOP_FIELDS)[number]) => (field === "turn" ? preset.turn ?? 0 : preset[field]);

/** Resolves a complete or derived preset against `library`; see the module comment for what fails. */
export function resolveMaterialPreset(raw: unknown, library: PresetLibrary = new Map()): ResolvedPreset {
  return resolve(raw, library, []);
}

function resolve(raw: unknown, library: PresetLibrary, trail: readonly string[]): ResolvedPreset {
  if (!isDerivedPreset(raw)) {
    const preset = normalizeMaterialPreset(raw);
    const given = raw as Record<string, unknown>, params = isObject(given.params) ? given.params : {};
    const sources: Record<string, ValueSource> = {};
    const of = (present: boolean): ValueSource => (present ? { source: "preset" } : { source: "default", generatorVersion: PROCEDURAL_MATERIALS_VERSION });
    for (const field of TOP_FIELDS) sources[field] = of(field === "seed" || given[field] !== undefined);
    for (const key of Object.keys(preset.params)) sources[`params.${key}`] = of(params[key] !== undefined);
    return { preset, sha256: presetSha256(preset), chain: [], sources };
  }
  const doc = raw as Record<string, unknown>;
  for (const key of Object.keys(doc)) {
    if (!["schema", "id", "label", "extends", "overrides"].includes(key)) {
      fail(`a derived preset has no field ${key}: it changes inherited values only through overrides`, key);
    }
  }
  if (doc.schema !== PROCEDURAL_MATERIAL_PRESET_SCHEMA) fail(`schema must be ${PROCEDURAL_MATERIAL_PRESET_SCHEMA}`, "schema");
  if (typeof doc.id !== "string" || !PRESET_ID.test(doc.id)) fail("id is a lowercase token of letters, digits, dots and dashes", "id");
  const id = doc.id as string;
  if (doc.label !== undefined && (typeof doc.label !== "string" || doc.label.length > 120)) fail("label is a string of at most 120 characters", "label");
  const pin = doc.extends;
  if (!isObject(pin) || Object.keys(pin).some((k) => k !== "id" && k !== "sha256")) fail(`${id}: extends is { id, sha256 }`, "extends");
  const parentId = (pin as Record<string, unknown>).id, pinned = (pin as Record<string, unknown>).sha256;
  if (typeof parentId !== "string" || !PRESET_ID.test(parentId)) fail(`${id}: extends.id is a preset id`, "extends.id");
  if (typeof pinned !== "string" || !SHA256.test(pinned)) fail(`${id}: extends.sha256 is the parent's lowercase SHA-256`, "extends.sha256");
  if (parentId === id) fail(`${id} extends itself`, "extends.id");
  const path = [...trail, id];
  if (path.includes(parentId as string)) fail(`inheritance cycle: ${[...path.slice(path.indexOf(parentId as string)), parentId].join(" → ")}`, "extends.id");
  if (path.length > MAX_PRESET_INHERITANCE) fail(`${path[0]}: inheritance is deeper than ${MAX_PRESET_INHERITANCE} presets`, "extends");
  const parentRaw = library.get(parentId as string);
  if (parentRaw === undefined) fail(`${id} extends ${parentId}, which is not in the preset library`, "extends.id");
  if (!isObject(parentRaw) || parentRaw.id !== parentId) fail(`the library's ${parentId} has another id`, "extends.id");
  let parent: ResolvedPreset;
  try { parent = resolve(parentRaw, library, path); } catch (error) {
    // A nested failure passes up unchanged; the preset that started the resolution names its parent once.
    if (trail.length) throw error;
    return fail(`${id} extends ${parentId}: ${error instanceof Error ? error.message : String(error)}`, "extends");
  }
  if (parent.sha256 !== pinned) {
    fail(`${id} pins ${parentId} at ${(pinned as string).slice(0, 12)}…, but its effective preset is now ${parent.sha256.slice(0, 12)}…: review the effective values and re-pin`, "extends.sha256");
  }
  const overrides = doc.overrides;
  if (!isObject(overrides)) fail(`${id}: overrides is an object`, "overrides");
  const o = overrides as Record<string, unknown>;
  for (const key of Object.keys(o)) if (!["seed", "size", "metresPerTile", "turn", "params"].includes(key)) fail(`${id}: overrides has no field ${key} (a family is never overridden)`, `overrides.${key}`);
  const params = o.params ?? {};
  if (!isObject(params)) fail(`${id}: overrides.params is an object`, "overrides.params");
  const spec = MATERIAL_FAMILY_SPECS[parent.preset.family];
  for (const key of Object.keys(params as object)) if (!spec.params.some((p) => p.key === key)) fail(`${id}: ${parent.preset.family} has no parameter ${key}`, `overrides.params.${key}`);
  const changed = [...TOP_FIELDS.filter((f) => o[f] !== undefined), ...Object.keys(params as object).map((k) => `params.${k}`)];
  if (!changed.length) fail(`${id}: overrides is empty; a derived preset changes at least one value`, "overrides");
  for (const field of changed) {
    const value = field.startsWith("params.") ? (params as Record<string, unknown>)[field.slice(7)] : o[field];
    const inherited = field.startsWith("params.") ? parent.preset.params[field.slice(7)] : top(parent.preset, field as (typeof TOP_FIELDS)[number]);
    if (value === inherited) fail(`${id}: overrides.${field} repeats the inherited value ${String(inherited)}`, `overrides.${field}`);
  }
  let preset: MaterialPreset;
  try {
    preset = normalizeMaterialPreset({
      ...parent.preset, id, label: doc.label ?? id,
      seed: o.seed ?? parent.preset.seed, size: o.size ?? parent.preset.size, metresPerTile: o.metresPerTile ?? parent.preset.metresPerTile, turn: o.turn ?? top(parent.preset, "turn"),
      params: { ...parent.preset.params, ...(params as object) },
    });
  } catch (error) {
    const field = error instanceof MaterialPresetError && error.field ? error.field : undefined;
    return fail(`${id}: ${error instanceof Error ? error.message : String(error)}`, field ? `overrides.${TOP_FIELDS.includes(field as never) ? field : `params.${field}`}` : "overrides");
  }
  const sources: Record<string, ValueSource> = {};
  for (const [field, source] of Object.entries(parent.sources)) {
    sources[field] = changed.includes(field) ? { source: "override" }
      : source.source === "override" || source.source === "preset" ? { source: "inherited", from: parentId as string } : source;
  }
  const own: PresetOverrides = {};
  for (const f of TOP_FIELDS) if (o[f] !== undefined) own[f] = o[f] as number;
  if (Object.keys(params as object).length) own.params = { ...(params as Record<string, ParamValue>) };
  const parentPin = { id: parentId as string, sha256: pinned as string };
  return { preset, sha256: presetSha256(preset), extends: parentPin, chain: [parentPin, ...parent.chain], overrides: own, sources };
}

/**
 * The derived document that turns `parent` into `child`: every differing value becomes an explicit override and the
 * parent is pinned by its current effective SHA-256. Fails when the family differs, the ids are equal or nothing differs.
 */
export function derivePresetDocument(parent: MaterialPreset, child: MaterialPreset): DerivedPresetDocument {
  if (parent.family !== child.family) fail(`${child.id} is ${child.family}, its parent ${parent.id} ${parent.family}: a family is never overridden`, "family");
  if (parent.id === child.id) fail(`a derived preset needs its own id, not ${parent.id}`, "id");
  const overrides: PresetOverrides = {};
  for (const f of TOP_FIELDS) if (top(child, f) !== top(parent, f)) overrides[f] = top(child, f);
  const params = Object.fromEntries(Object.entries(child.params).filter(([k, v]) => parent.params[k] !== v));
  if (Object.keys(params).length) overrides.params = params;
  if (!Object.keys(overrides).length) fail(`${child.id} has the same values as ${parent.id}; nothing to override`, "overrides");
  return {
    schema: PROCEDURAL_MATERIAL_PRESET_SCHEMA, id: child.id, ...(child.label !== child.id ? { label: child.label } : {}),
    extends: { id: parent.id, sha256: presetSha256(parent) }, overrides,
  };
}

/** A library of raw documents by id; duplicate ids fail. */
export function presetLibrary(documents: Iterable<unknown>): Map<string, unknown> {
  const library = new Map<string, unknown>();
  for (const doc of documents) {
    const id = isObject(doc) ? doc.id : undefined;
    if (typeof id !== "string") fail("every library preset has an id", "id");
    if (library.has(id as string)) fail(`the preset library holds ${id} twice`, "id");
    library.set(id as string, doc);
  }
  return library;
}
