// Material appearance families (#141, moved onto procedural materials by #955): stable state ids mapped to appearances
// of one procedural material, such as dry, damp and wet soil. The relief is family-wide: a state changes only the
// parameters that colour and shade the surface, so every state shares the base's height and normal. The family
// generates the base once and each state's colour and roughness; a state whose relief differs fails closed.
// Contract: docs/material-appearances.md.
import path from "node:path";
import { canonicalJson, compareCodeUnitStrings } from "./canonical.js";
import { sha256Text } from "./hash.js";
import type { AssetRef, DeepReadonly } from "./operations.js";
import { storeProceduralMaterial } from "./procedural-material-assets.js";
import { MATERIAL_FAMILY_SPECS, generateMaterial, normalizeMaterialPreset, type MaterialPreset, type ParamValue } from "./procedural-materials.js";

/** The parameters a state may change: colours, roughness and the ground's moisture, none of which moves the relief. */
export const MATERIAL_APPEARANCE_PARAMS = Object.freeze(["colour", "plantColour", "gapColour", "roughness", "moisture"] as const);
export const MATERIAL_APPEARANCE_INVARIANTS = Object.freeze({ shared: Object.freeze(["height", "normal"] as const), varying: Object.freeze(["color", "roughness"] as const) });

export type MaterialAppearanceState = { id: string; params: Record<string, ParamValue> };
export type MaterialAppearanceFamily = { schemaVersion: 1; id: string; base: MaterialPreset; states: MaterialAppearanceState[] };

function object(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new Error(`${label} must be a plain object`);
  const p = value as Record<string, unknown>;
  if (Object.keys(p).some((k) => !keys.includes(k)) || keys.some((k) => !Object.hasOwn(p, k))) throw new Error(`${label} requires exactly ${keys.join(", ")}`);
  return p;
}
function token(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length > 64 || !/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(value)) throw new Error(`${label} must be a portable lowercase token of at most 64 characters`);
  return value;
}
const statePreset = (base: MaterialPreset, state: MaterialAppearanceState) =>
  normalizeMaterialPreset({ ...base, id: `${base.id}.${state.id}`, label: `${base.label}: ${state.id}`, params: { ...base.params, ...state.params } });

/** Validates the base and every state before anything is generated; states are ordered by id, not declaration order. */
export function normalizeMaterialAppearanceFamily(value: unknown): MaterialAppearanceFamily {
  const p = object(value, ["schemaVersion", "id", "base", "states"], "material appearance family");
  if (p.schemaVersion !== 1) throw new Error("material appearance family requires schemaVersion 1");
  const base = normalizeMaterialPreset(p.base), spec = MATERIAL_FAMILY_SPECS[base.family];
  if (!Array.isArray(p.states) || p.states.length < 1 || p.states.length > 8) throw new Error("material appearance family requires 1..8 states");
  const seen = new Set<string>();
  const states = p.states.map((raw): MaterialAppearanceState => {
    const s = object(raw, ["id", "params"], "material appearance state"), id = token(s.id, "state id");
    if (seen.has(id)) throw new Error(`duplicate material appearance state '${id}'`);
    seen.add(id);
    const params = s.params;
    if (!params || typeof params !== "object" || Array.isArray(params)) throw new Error(`state ${id} params must be an object`);
    for (const key of Object.keys(params)) {
      if (!(MATERIAL_APPEARANCE_PARAMS as readonly string[]).includes(key)) throw new Error(`state ${id} may change only ${MATERIAL_APPEARANCE_PARAMS.join(", ")}, not ${key}: the relief is the base's`);
      if (!spec.params.some((param) => param.key === key)) throw new Error(`state ${id}: ${base.family} has no parameter ${key}`);
    }
    // The material's own validation of every value.
    statePreset(base, { id, params: params as Record<string, ParamValue> });
    return { id, params: { ...(params as Record<string, ParamValue>) } };
  }).sort((a, b) => compareCodeUnitStrings(a.id, b.id));
  return { schemaVersion: 1, id: token(p.id, "family id"), base, states };
}

export type MaterialAppearanceStateResult = { id: string; preset: MaterialPreset; presetSha256: string; outputs: { color: AssetRef; roughness: AssetRef } };
export type MaterialAppearanceResult = {
  schemaVersion: 1; family: MaterialAppearanceFamily; familySha256: string; invariants: typeof MATERIAL_APPEARANCE_INVARIANTS;
  shared: { height: AssetRef; normal: AssetRef }; states: MaterialAppearanceStateResult[];
};

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Stores the base's height and normal once and each state's colour and roughness (or only `states`). A state whose
 * height or normal differs from the base's fails before anything of it is stored. The AbortSignal is checked between
 * states; a cancelled call returns no result.
 */
export async function executeMaterialAppearanceFamily(
  root: string, value: unknown, { signal, states: only }: { signal?: AbortSignal; states?: readonly string[] } = {},
): Promise<MaterialAppearanceResult> {
  if (typeof root !== "string" || !path.isAbsolute(root)) throw new Error("material appearance root must be absolute");
  signal?.throwIfAborted();
  const family = normalizeMaterialAppearanceFamily(value);
  for (const id of only ?? []) if (!family.states.some((s) => s.id === id)) throw new Error(`unknown material appearance state '${id}'`);
  const baseMaps = generateMaterial(family.base);
  const shared = await storeProceduralMaterial(root, family.base, { channels: ["height", "normal"], maps: baseMaps });
  const states: MaterialAppearanceStateResult[] = [];
  for (const state of family.states.filter((s) => !only || only.includes(s.id))) {
    signal?.throwIfAborted();
    const preset = statePreset(family.base, state), maps = generateMaterial(preset);
    if (!same(maps.height, baseMaps.height) || !same(maps.normal, baseMaps.normal)) throw new Error(`state ${state.id} changes the relief: its height or normal differs from the base's`);
    const stored = await storeProceduralMaterial(root, preset, { channels: ["color", "roughness"], maps });
    states.push({ id: state.id, preset, presetSha256: stored.presetSha256, outputs: { color: stored.outputs.color!, roughness: stored.outputs.roughness! } });
  }
  signal?.throwIfAborted();
  return {
    schemaVersion: 1, family, familySha256: sha256Text(canonicalJson(family as never)), invariants: MATERIAL_APPEARANCE_INVARIANTS,
    shared: { height: shared.outputs.height!, normal: shared.outputs.normal! }, states,
  };
}

function deepFreeze<T>(value: T): DeepReadonly<T> {
  if (typeof value === "object" && value !== null) { Object.freeze(value); for (const nested of Object.values(value)) deepFreeze(nested); }
  // All nested arrays and records are frozen before exposure.
  return value as DeepReadonly<T>;
}

/** The fine soil preset (examples/procedural-materials/presets/ground.soil.fine.json), the moisture family's base. */
const SOIL_FINE: MaterialPreset = {
  schema: "procedural-material-preset-v1", id: "ground.soil.fine", label: "Fine soil", family: "ground", seed: 42, size: 256, metresPerTile: 2,
  params: { kind: "dirt", colour: "#6b4a2c", roughness: .85, pebbles: .1, pebbleCells: 32, moisture: .1, normalStrength: .8 },
};
/** Dry, damp and wet soil: wetter soil is darker and glossier while the relief stays identical. */
export const MATERIAL_APPEARANCE_PRESETS = deepFreeze({
  soilMoisture: {
    schemaVersion: 1, id: "soil.moisture", base: normalizeMaterialPreset(SOIL_FINE), states: [
      { id: "dry", params: { colour: "#80603e", moisture: 0, roughness: .95 } },
      { id: "damp", params: { moisture: .35 } },
      { id: "wet", params: { colour: "#5a3c22", moisture: .9, roughness: .9 } },
    ],
  } satisfies MaterialAppearanceFamily,
});
