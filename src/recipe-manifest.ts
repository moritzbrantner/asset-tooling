// Recipe parameter manifests (#1042, epic #1041; docs/recipe-manifests.md): a Blender recipe family's species and
// pieces as data, so a tool can list and edit them, the build can validate them before Blender starts, and an edit to
// one species reruns only that species' runs.
//
// A manifest (schema recipe-manifest-v1, schemas/recipe-manifest-v1.schema.json) generalises the Outpost house's
// (#1004, src/outpost-house-recipe.ts) from one family-wide list to recipes of several pieces:
//
// - `parameters`: typed descriptors keyed by dotted keys (`height`, `grow.cards`), as the Material Studio's ParamSpec
//   with a range, step, unit, help and the component that reads it. `forms` names the piece forms a descriptor applies
//   to, so each piece has its own parameter list (a bare snag has no crown); `default` is the family's value.
// - `settings`: family-wide values the recipe reads for every piece of their forms (individual variation, levels of
//   detail), described the same way.
// - `forms`: the kinds of piece the recipe builds, with their levels, individuals and whether they build as components.
// - `components`: the lockable components of a component build (#139), named by its stage ids, with what each comes
//   after, so an edit reruns its owner and what depends on it.
// - `seedGroups`: named seeds and the components they feed; a group left unset takes the individual's own seed.
// - `pieces`: each piece's form, seed and values over the defaults.
//
// A run of the recipe takes one piece, resolved (`recipePieceInput`): its form, seed and every value its form reads,
// plus the settings of its form. That file is a declared input of the run, so its SHA-256 is part of the run's cache
// key and an edit to one piece leaves every other piece's runs as they were. Labels and help are not in it.
import { canonicalJson } from "./canonical.js";

export const RECIPE_MANIFEST_SCHEMA = "recipe-manifest-v1";
/** One piece of a manifest, resolved: the declared input of a recipe run. */
export const RECIPE_PIECE_SCHEMA = "recipe-piece-v1";
/** The read side: every piece's parameter list with its values, for a workbench or the recipe server (#1041). */
export const RECIPE_PARAMETERS_SCHEMA = "recipe-parameters-v1";

export const PARAM_KINDS = ["number", "integer", "boolean", "choice", "colour", "rgb", "pair", "curve"] as const;
export type ParamKind = (typeof PARAM_KINDS)[number];

interface ParamBase {
  /** A dotted key: `height`, `grow.cards`, `crown.envelope.bands`. A key is never also the prefix of another. */
  key: string; label: string; help: string;
  /** The component that reads it first; an edit in a component build reruns it and what comes after it. */
  component?: string;
  /** The piece forms it applies to; every form when left out. */
  forms?: string[];
  /** May be left unset by a piece (it then has none); a parameter neither optional nor defaulted is required. */
  optional?: true;
  unit?: string;
}
/**
 * A parameter's descriptor. `number` and `integer` have a range (and a slider `step`); `colour` is a lowercase sRGB
 * `#rrggbb`; `rgb` three linear values 0..1; `pair` two numbers in range (`ordered`: least first; `integer`: whole
 * numbers); `curve` points `[t, value]` with t rising from 0 to 1. `nullable` allows null as a value.
 */
export type ParamSpec =
  | (ParamBase & { kind: "number"; min: number; max: number; step?: number; nullable?: true; default?: number | null })
  | (ParamBase & { kind: "integer"; min: number; max: number; default?: number })
  | (ParamBase & { kind: "boolean"; default?: boolean })
  | (ParamBase & { kind: "choice"; options: string[]; default?: string })
  | (ParamBase & { kind: "colour"; default?: string })
  | (ParamBase & { kind: "rgb"; default?: [number, number, number] })
  | (ParamBase & { kind: "pair"; min: number; max: number; integer?: true; ordered?: true; nullable?: true; default?: [number, number] | null })
  | (ParamBase & { kind: "curve"; min: number; max: number; default?: [number, number][] });

export interface RecipeComponent {
  /** A component kind, owner of parameters. */
  id: string; label: string; help: string;
  /** The component build's stage ids (src/component-builds.ts) this component is: what a workbench locks. */
  stages: string[];
  /** The components it reads: an edit to one of them reruns this one too. */
  after: string[];
}
export interface RecipeSeedGroup { id: string; label: string; help: string; components: string[] }
export interface RecipeForm {
  label: string; help: string;
  /** The levels of detail a piece of this form builds. */
  levels: number[];
  /** Individuals per piece of this form, when not the family's. */
  individuals?: number;
  /** Pieces of this form also build as components. */
  componentBuild?: true;
}
export interface RecipePiece {
  label: string; description?: string; form: string;
  /** The piece's seed: its first individual's, and every seed group's unless a build sets the group. */
  seed: number;
  /** Values by parameter key, over the defaults. */
  params: Record<string, unknown>;
}
export interface RecipeManifest {
  schema: typeof RECIPE_MANIFEST_SCHEMA;
  /** The recipe family, a lowercase token: also the recipe the resolved pieces name. */
  recipe: string;
  label: string;
  description: string;
  /** Generation semantics: bumped when the same values would build something else. The recipe accepts its own. */
  version: number;
  /** The Blender recipe, repository-relative. */
  script: string;
  /** Individuals per piece (a form may have its own). */
  individuals: number;
  components: RecipeComponent[];
  seedGroups: RecipeSeedGroup[];
  settings: ParamSpec[];
  parameters: ParamSpec[];
  forms: Record<string, RecipeForm>;
  pieces: Record<string, RecipePiece>;
}

/** A manifest error: the JSON path of what is wrong (`$.pieces.oak.params['grow.cards']`) and why. */
export class RecipeManifestError extends Error {
  constructor(readonly path: string, readonly reason: string) {
    super(`${path}: ${reason}`);
    this.name = "RecipeManifestError";
  }
}

const TOKEN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STAGE = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const KEY = /^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)*$/;
const HEX = /^#[0-9a-f]{6}$/;
export const RECIPE_SEED_MAX = 2 ** 31 - 1;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
/** A parameter's place under its parent path: bracketed, since a dotted key is one name. */
export const keyPath = (at: string, key: string) => `${at}['${key}']`;

function exactKeys(value: Record<string, unknown>, required: readonly string[], optional: readonly string[], at: string) {
  for (const key of required) if (!Object.hasOwn(value, key)) throw new RecipeManifestError(at, `missing '${key}'`);
  for (const key of Object.keys(value)) if (!required.includes(key) && !optional.includes(key)) throw new RecipeManifestError(`${at}.${key}`, "is not a known field");
}

function text(value: unknown, at: string): string {
  if (typeof value !== "string" || !value.trim()) throw new RecipeManifestError(at, "must be a non-empty string");
  return value;
}

function token(value: unknown, at: string, pattern = TOKEN): string {
  if (typeof value !== "string" || !pattern.test(value)) throw new RecipeManifestError(at, "must be a lowercase token");
  return value;
}

function positive(value: unknown, at: string): number {
  if (!Number.isInteger(value) || (value as number) < 1) throw new RecipeManifestError(at, "must be a positive integer");
  return value as number;
}

function checkSeed(value: unknown, at: string): number {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > RECIPE_SEED_MAX) throw new RecipeManifestError(at, `must be an integer seed 0..${RECIPE_SEED_MAX}`);
  return value as number;
}

function inRange(value: number, spec: { min: number; max: number }, at: string) {
  if (value < spec.min) throw new RecipeManifestError(at, `${value} is below the minimum ${spec.min}`);
  if (value > spec.max) throw new RecipeManifestError(at, `${value} is above the maximum ${spec.max}`);
}

/** Whether `value` is a value of `spec`; throws naming `at` and the reason when it is not. */
export function checkParamValue(spec: ParamSpec, value: unknown, at: string): void {
  if (value === null) {
    if ("nullable" in spec && spec.nullable) return;
    throw new RecipeManifestError(at, "may not be null");
  }
  switch (spec.kind) {
    case "number":
      if (!isNumber(value)) throw new RecipeManifestError(at, `must be a number${spec.nullable ? " or null" : ""}`);
      inRange(value, spec, at);
      return;
    case "integer":
      if (!Number.isInteger(value)) throw new RecipeManifestError(at, "must be an integer");
      inRange(value as number, spec, at);
      return;
    case "boolean":
      if (typeof value !== "boolean") throw new RecipeManifestError(at, "must be true or false");
      return;
    case "choice":
      if (typeof value !== "string" || !spec.options.includes(value)) throw new RecipeManifestError(at, `must be one of ${spec.options.join(", ")}`);
      return;
    case "colour":
      if (typeof value !== "string" || !HEX.test(value)) throw new RecipeManifestError(at, "must be a lowercase #rrggbb sRGB colour");
      return;
    case "rgb":
      if (!Array.isArray(value) || value.length !== 3) throw new RecipeManifestError(at, "must be three linear values [r, g, b]");
      value.forEach((channel, index) => {
        if (!isNumber(channel)) throw new RecipeManifestError(`${at}[${index}]`, "must be a number");
        inRange(channel, { min: 0, max: 1 }, `${at}[${index}]`);
      });
      return;
    case "pair":
      if (!Array.isArray(value) || value.length !== 2) throw new RecipeManifestError(at, `must be two ${spec.integer ? "integers" : "numbers"}${spec.nullable ? " or null" : ""}`);
      value.forEach((item, index) => {
        if (spec.integer ? !Number.isInteger(item) : !isNumber(item)) throw new RecipeManifestError(`${at}[${index}]`, `must be ${spec.integer ? "an integer" : "a number"}`);
        inRange(item as number, spec, `${at}[${index}]`);
      });
      if (spec.ordered && value[0] > value[1]) throw new RecipeManifestError(at, `must be [least, most]: ${value[0]} is above ${value[1]}`);
      return;
    case "curve": {
      if (!Array.isArray(value) || value.length < 2) throw new RecipeManifestError(at, "must list at least two [t, value] points");
      let previous = -Infinity;
      value.forEach((point, index) => {
        const here = `${at}[${index}]`;
        if (!Array.isArray(point) || point.length !== 2 || !isNumber(point[0]) || !isNumber(point[1])) throw new RecipeManifestError(here, "must be a [t, value] point");
        if (point[0] <= previous) throw new RecipeManifestError(`${here}[0]`, "t must rise from point to point");
        previous = point[0];
        inRange(point[1], spec, `${here}[1]`);
      });
      if (value[0][0] !== 0 || value.at(-1)[0] !== 1) throw new RecipeManifestError(at, "must run from t 0 to t 1");
      return;
    }
  }
}

const KIND_FIELDS: Record<ParamKind, { required: string[]; optional: string[] }> = {
  number: { required: ["min", "max"], optional: ["step", "nullable"] },
  integer: { required: ["min", "max"], optional: [] },
  boolean: { required: [], optional: [] },
  choice: { required: ["options"], optional: [] },
  colour: { required: [], optional: [] },
  rgb: { required: [], optional: [] },
  pair: { required: ["min", "max"], optional: ["integer", "ordered", "nullable"] },
  curve: { required: ["min", "max"], optional: [] },
};

function checkSpec(value: unknown, at: string, context: { components: string[]; forms: string[]; setting: boolean }): ParamSpec {
  if (!isObject(value)) throw new RecipeManifestError(at, "must be an object");
  const kind = value.kind as ParamKind;
  if (!PARAM_KINDS.includes(kind)) throw new RecipeManifestError(`${at}.kind`, `must be one of ${PARAM_KINDS.join(", ")}`);
  const ownerRequired = context.components.length > 0;
  exactKeys(value, ["key", "label", "help", "kind", ...(ownerRequired ? ["component"] : []), ...KIND_FIELDS[kind].required, ...(context.setting ? ["default"] : [])],
    ["component", "forms", "default", "unit", ...(context.setting ? [] : ["optional"]), ...KIND_FIELDS[kind].optional], at);
  if (typeof value.key !== "string" || !KEY.test(value.key)) throw new RecipeManifestError(`${at}.key`, "must be a dotted key of lowerCamelCase names");
  text(value.label, `${at}.label`);
  text(value.help, `${at}.help`);
  if (ownerRequired && !context.components.includes(value.component as string)) throw new RecipeManifestError(`${at}.component`, `must be one of ${context.components.join(", ")}`);
  if (!ownerRequired && value.component !== undefined) throw new RecipeManifestError(`${at}.component`, "names a component, but the manifest declares none");
  if (value.unit !== undefined) text(value.unit, `${at}.unit`);
  if (value.forms !== undefined) {
    if (!Array.isArray(value.forms) || !value.forms.length) throw new RecipeManifestError(`${at}.forms`, "must list forms");
    value.forms.forEach((form, index) => {
      if (!context.forms.includes(form as string)) throw new RecipeManifestError(`${at}.forms[${index}]`, `must be one of ${context.forms.join(", ")}`);
    });
  }
  for (const flag of ["optional", "nullable", "integer", "ordered"]) {
    if (value[flag] !== undefined && value[flag] !== true) throw new RecipeManifestError(`${at}.${flag}`, "is true or left out");
  }
  if (value.optional && value.default !== undefined) throw new RecipeManifestError(`${at}.optional`, "an optional parameter has no default");
  if ("min" in value) {
    for (const field of ["min", "max"]) if (!isNumber(value[field])) throw new RecipeManifestError(`${at}.${field}`, "must be a number");
    if ((value.min as number) > (value.max as number)) throw new RecipeManifestError(at, "needs min <= max");
    if (kind === "integer" && (!Number.isInteger(value.min) || !Number.isInteger(value.max))) throw new RecipeManifestError(at, "an integer's min and max are integers");
  }
  if (value.step !== undefined && (!isNumber(value.step) || value.step <= 0)) throw new RecipeManifestError(`${at}.step`, "must be a positive number");
  if (kind === "choice" && (!Array.isArray(value.options) || !value.options.length || !value.options.every((o) => typeof o === "string" && TOKEN.test(o)))) {
    throw new RecipeManifestError(`${at}.options`, "must list lowercase tokens");
  }
  const spec = value as unknown as ParamSpec;
  if (value.default !== undefined) checkParamValue(spec, value.default, `${at}.default`);
  return spec;
}

function checkSpecList(value: unknown, at: string, context: { components: string[]; forms: string[]; setting: boolean }): ParamSpec[] {
  if (!Array.isArray(value)) throw new RecipeManifestError(at, "must be a list");
  const specs = value.map((spec, index) => checkSpec(spec, `${at}[${index}]`, context));
  const keys = specs.map((spec) => spec.key);
  keys.forEach((key, index) => {
    if (keys.indexOf(key) !== index) throw new RecipeManifestError(`${at}[${index}].key`, `declares '${key}' twice`);
    const group = keys.find((other) => other.startsWith(`${key}.`));
    if (group) throw new RecipeManifestError(`${at}[${index}].key`, `'${key}' is a value and also the group of '${group}'`);
  });
  return specs;
}

/** Whether `spec` applies to pieces of `form`. */
export const appliesTo = (spec: ParamSpec, form: string) => spec.forms === undefined || spec.forms.includes(form);

/**
 * The manifest, validated: unknown fields, kinds, forms, components, seed groups and keys; every default and every
 * piece's value against its descriptor (out of range, off its choices, the wrong shape); a piece's values its form
 * does not read; a required value a piece leaves unset; and an optional group set in part. Each failure names its
 * JSON path. `expect` pins the recipe, its version, its forms and its pieces, as the recipe's build knows them.
 */
export function validateRecipeManifest(value: unknown, expect: { recipe?: string; version?: number; forms?: readonly string[]; pieces?: readonly string[] } = {}): RecipeManifest {
  if (!isObject(value)) throw new RecipeManifestError("$", "must be an object");
  exactKeys(value, ["schema", "recipe", "label", "description", "version", "script", "individuals", "components", "seedGroups", "settings", "parameters", "forms", "pieces"], [], "$");
  if (value.schema !== RECIPE_MANIFEST_SCHEMA) throw new RecipeManifestError("$.schema", `must be ${RECIPE_MANIFEST_SCHEMA}`);
  const recipe = token(value.recipe, "$.recipe");
  if (expect.recipe !== undefined && recipe !== expect.recipe) throw new RecipeManifestError("$.recipe", `must be ${expect.recipe}`);
  text(value.label, "$.label");
  text(value.description, "$.description");
  const version = positive(value.version, "$.version");
  if (expect.version !== undefined && version !== expect.version) throw new RecipeManifestError("$.version", `is ${version}; the recipe builds version ${expect.version}`);
  text(value.script, "$.script");
  const individuals = positive(value.individuals, "$.individuals");

  if (!isObject(value.forms) || !Object.keys(value.forms).length) throw new RecipeManifestError("$.forms", "must name forms");
  const forms = Object.keys(value.forms);
  for (const [id, form] of Object.entries(value.forms)) {
    const at = `$.forms.${id}`;
    token(id, at);
    if (!isObject(form)) throw new RecipeManifestError(at, "must be an object");
    exactKeys(form, ["label", "help", "levels"], ["individuals", "componentBuild"], at);
    text(form.label, `${at}.label`);
    text(form.help, `${at}.help`);
    const levels = form.levels;
    if (!Array.isArray(levels) || !levels.length || !levels.every((level, index) => Number.isInteger(level) && level >= 0 && (index === 0 || level > levels[index - 1]))) {
      throw new RecipeManifestError(`${at}.levels`, "must list rising levels of detail from 0");
    }
    if (form.individuals !== undefined && positive(form.individuals, `${at}.individuals`) > individuals) throw new RecipeManifestError(`${at}.individuals`, `is more than the family's ${individuals}`);
    if (form.componentBuild !== undefined && form.componentBuild !== true) throw new RecipeManifestError(`${at}.componentBuild`, "is true or left out");
  }
  if (expect.forms && (forms.length !== expect.forms.length || !expect.forms.every((form) => forms.includes(form)))) {
    throw new RecipeManifestError("$.forms", `must be exactly ${expect.forms.join(", ")}, the forms the recipe builds`);
  }

  if (!Array.isArray(value.components)) throw new RecipeManifestError("$.components", "must be a list");
  const components: string[] = [], stages = new Set<string>();
  value.components.forEach((component, index) => {
    const at = `$.components[${index}]`;
    if (!isObject(component)) throw new RecipeManifestError(at, "must be an object");
    exactKeys(component, ["id", "label", "help", "stages", "after"], [], at);
    const id = token(component.id, `${at}.id`);
    if (components.includes(id)) throw new RecipeManifestError(`${at}.id`, `declares '${id}' twice`);
    text(component.label, `${at}.label`);
    text(component.help, `${at}.help`);
    if (!Array.isArray(component.stages) || !component.stages.length) throw new RecipeManifestError(`${at}.stages`, "must list the component build's stage ids");
    component.stages.forEach((stage, at2) => {
      token(stage, `${at}.stages[${at2}]`, STAGE);
      if (stages.has(stage as string)) throw new RecipeManifestError(`${at}.stages[${at2}]`, `stage '${stage}' belongs to two components`);
      stages.add(stage as string);
    });
    if (!Array.isArray(component.after)) throw new RecipeManifestError(`${at}.after`, "must list the components it reads");
    component.after.forEach((upstream, at2) => {
      if (!components.includes(upstream as string)) throw new RecipeManifestError(`${at}.after[${at2}]`, "must name an earlier component");
    });
    components.push(id);
  });
  if (components.length && !Object.values(value.forms).some((form) => (form as RecipeForm).componentBuild)) {
    throw new RecipeManifestError("$.components", "are declared, but no form builds as components");
  }
  if (!components.length && Object.values(value.forms).some((form) => (form as RecipeForm).componentBuild)) {
    throw new RecipeManifestError("$.components", "must be declared for a form that builds as components");
  }

  if (!Array.isArray(value.seedGroups)) throw new RecipeManifestError("$.seedGroups", "must be a list");
  const groups: string[] = [];
  value.seedGroups.forEach((group, index) => {
    const at = `$.seedGroups[${index}]`;
    if (!isObject(group)) throw new RecipeManifestError(at, "must be an object");
    exactKeys(group, ["id", "label", "help", "components"], [], at);
    const id = token(group.id, `${at}.id`);
    if (groups.includes(id)) throw new RecipeManifestError(`${at}.id`, `declares '${id}' twice`);
    groups.push(id);
    text(group.label, `${at}.label`);
    text(group.help, `${at}.help`);
    if (!Array.isArray(group.components) || !group.components.length) throw new RecipeManifestError(`${at}.components`, "must list the components it feeds");
    group.components.forEach((component, at2) => {
      if (!components.includes(component as string)) throw new RecipeManifestError(`${at}.components[${at2}]`, `must be one of ${components.join(", ") || "the manifest's components (none)"}`);
    });
  });

  const settings = checkSpecList(value.settings, "$.settings", { components, forms, setting: true });
  const parameters = checkSpecList(value.parameters, "$.parameters", { components, forms, setting: false });
  const settingKeys = new Set(settings.map((spec) => spec.key));
  parameters.forEach((spec, index) => {
    if (settingKeys.has(spec.key)) throw new RecipeManifestError(`$.parameters[${index}].key`, `'${spec.key}' is also a setting`);
  });

  if (!isObject(value.pieces) || !Object.keys(value.pieces).length) throw new RecipeManifestError("$.pieces", "must name pieces");
  const manifest = value as unknown as RecipeManifest;
  for (const [id, piece] of Object.entries(value.pieces)) {
    const at = `$.pieces.${id}`;
    token(id, at);
    if (!isObject(piece)) throw new RecipeManifestError(at, "must be an object");
    exactKeys(piece, ["label", "form", "seed", "params"], ["description"], at);
    text(piece.label, `${at}.label`);
    if (piece.description !== undefined) text(piece.description, `${at}.description`);
    if (!forms.includes(piece.form as string)) throw new RecipeManifestError(`${at}.form`, `must be one of ${forms.join(", ")}`);
    checkSeed(piece.seed, `${at}.seed`);
    if (!isObject(piece.params)) throw new RecipeManifestError(`${at}.params`, "must be an object");
    resolveRecipePiece(manifest, id);
  }
  if (expect.pieces) {
    const ids = Object.keys(value.pieces);
    const missing = expect.pieces.filter((id) => !ids.includes(id)), extra = ids.filter((id) => !expect.pieces!.includes(id));
    if (missing.length || extra.length) throw new RecipeManifestError("$.pieces", `must be the kit's pieces ${expect.pieces.join(", ")}${missing.length ? `; missing ${missing.join(", ")}` : ""}${extra.length ? `; not in the kit: ${extra.join(", ")}` : ""}`);
  }
  return manifest;
}

/** A piece to build: a manifest piece with edits over its values (a workbench's unaccepted changes). */
export interface RecipePieceRequest {
  /** Values by parameter key, over the piece's. */
  set?: Record<string, unknown>;
}
export interface ResolvedRecipePiece {
  recipe: string; version: number; piece: string; form: string; seed: number; levels: number[];
  /** Every value the piece's form reads, by key, sorted; an unset optional parameter is absent. */
  params: Record<string, unknown>;
  /** The settings of the piece's form, by key, sorted. */
  settings: Record<string, unknown>;
}

const sortedEntries = (entries: [string, unknown][]) => Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
/** A key's group: everything before its last dot (`twigBark` for `twigBark.cell`), or "" at the top. */
const groupOf = (key: string) => key.slice(0, Math.max(0, key.lastIndexOf(".")));

/**
 * One piece with its defaults filled in, checked as `validateRecipeManifest` checks it, and `request.set` applied over
 * it (each edit checked against its descriptor, at `$.request.set['key']`).
 */
export function resolveRecipePiece(manifest: RecipeManifest, pieceId: string, request: RecipePieceRequest = {}): ResolvedRecipePiece {
  const piece = manifest.pieces[pieceId];
  if (!piece) throw new RecipeManifestError(`$.pieces.${pieceId}`, `is not a piece of ${manifest.recipe}`);
  const at = `$.pieces.${pieceId}`;
  const specs = new Map(manifest.parameters.filter((spec) => appliesTo(spec, piece.form)).map((spec) => [spec.key, spec]));
  const all = new Map(manifest.parameters.map((spec) => [spec.key, spec]));
  for (const [source, values] of [[`${at}.params`, piece.params], ["$.request.set", request.set ?? {}]] as const) {
    if (!isObject(values)) throw new RecipeManifestError(source, "must be an object");
    for (const [key, value] of Object.entries(values)) {
      const here = keyPath(source, key);
      const spec = specs.get(key);
      if (!spec) throw new RecipeManifestError(here, all.has(key) ? `is not a parameter of the ${piece.form} form` : `is not a parameter of ${manifest.recipe}`);
      checkParamValue(spec, value, here);
    }
  }
  const pick = (key: string) => (request.set && Object.hasOwn(request.set, key) ? request.set[key] : Object.hasOwn(piece.params, key) ? piece.params[key] : specs.get(key)!.default);
  const params: [string, unknown][] = [];
  for (const spec of specs.values()) {
    const value = pick(spec.key);
    if (value !== undefined) params.push([spec.key, structuredClone(value)]);
    else if (!spec.optional) throw new RecipeManifestError(keyPath(`${at}.params`, spec.key), `is required for the ${piece.form} form and has no default`);
  }
  // An optional group is set whole or not at all: twigBark.cell without twigBark.tint is a mistake, not a default.
  const set = new Set(params.map(([key]) => key));
  for (const spec of specs.values()) {
    if (!spec.optional || set.has(spec.key)) continue;
    const sibling = [...specs.values()].find((other) => other.optional && groupOf(other.key) === groupOf(spec.key) && set.has(other.key));
    if (sibling) throw new RecipeManifestError(keyPath(`${at}.params`, spec.key), `is needed with '${sibling.key}' (its group is set whole or not at all)`);
  }
  const settings = manifest.settings.filter((spec) => appliesTo(spec, piece.form)).map((spec): [string, unknown] => [spec.key, structuredClone(spec.default)]);
  return {
    recipe: manifest.recipe, version: manifest.version, piece: pieceId, form: piece.form, seed: piece.seed, levels: [...manifest.forms[piece.form]!.levels],
    params: sortedEntries(params), settings: sortedEntries(settings),
  };
}

/** The resolved piece as a run's declared input: canonical JSON, a SHA-256 per piece. */
export function recipePieceInput(resolved: ResolvedRecipePiece): Uint8Array {
  const params = Object.fromEntries(Object.entries(resolved.params).filter(([key]) => !isBuildParameter(key)));
  return new TextEncoder().encode(`${canonicalJson({ schema: RECIPE_PIECE_SCHEMA, ...resolved, params } as never)}\n`);
}

/**
 * The parameter groups a kit build's own steps read after the recipe, not the recipe itself: `impostor.*`, the piece's
 * octahedral impostor (#1060, mesh.impostor.octahedral@1). They stay in the manifest with the piece's other values, but
 * out of the recipe's `species` input, so an edit to them reruns the impostor and nothing the recipe built.
 */
export const BUILD_PARAMETER_GROUPS = ["impostor"] as const;
const isBuildParameter = (key: string) => BUILD_PARAMETER_GROUPS.some((group) => key.startsWith(`${group}.`));

/** The piece's values in one build group (`impostor`), by key within it (`impostor.frames` as `frames`). */
export function buildParameters(resolved: ResolvedRecipePiece, group: (typeof BUILD_PARAMETER_GROUPS)[number]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(resolved.params).filter(([key]) => key.startsWith(`${group}.`)).map(([key, value]) => [key.slice(group.length + 1), value]));
}

/** How many individuals a piece of `form` has. */
export const formIndividuals = (manifest: RecipeManifest, form: string) => manifest.forms[form]?.individuals ?? manifest.individuals;

/** The components `component` reads, directly or through others, and itself. */
export function componentsBefore(manifest: RecipeManifest, component: string): string[] {
  const reached = new Set([component]);
  for (const candidate of [...manifest.components].reverse()) if (reached.has(candidate.id)) for (const upstream of candidate.after) reached.add(upstream);
  return manifest.components.map((c) => c.id).filter((id) => reached.has(id));
}

/**
 * The edits a component build hands `component`: those owned by it or by a component it reads, so every stage sees
 * the same piece as far as it reads it, and an edit reruns its owner and what comes after it, nothing before.
 */
export function editsFor(manifest: RecipeManifest, set: Record<string, unknown>, component: string): Record<string, unknown> {
  const owners = new Set(componentsBefore(manifest, component));
  const specs = new Map(manifest.parameters.map((spec) => [spec.key, spec]));
  return sortedEntries(Object.entries(set).filter(([key]) => !isBuildParameter(key) && owners.has(specs.get(key)?.component ?? "")).map(([key, value]): [string, unknown] => [key, structuredClone(value)]));
}

/**
 * What a parameter listing gives a tool: the recipe, its components (lockable by stage id), seed groups, forms and
 * settings, and every piece's own parameter list, each descriptor with the piece's value (absent for an unset
 * optional parameter).
 */
export function recipeParameters(manifest: RecipeManifest) {
  return {
    schema: RECIPE_PARAMETERS_SCHEMA, recipe: manifest.recipe, label: manifest.label, description: manifest.description, version: manifest.version,
    script: manifest.script, individuals: manifest.individuals, components: manifest.components, seedGroups: manifest.seedGroups, forms: manifest.forms,
    settings: manifest.settings.map((spec) => ({ ...spec, value: spec.default })),
    pieces: Object.fromEntries(Object.entries(manifest.pieces).map(([id, piece]) => {
      const resolved = resolveRecipePiece(manifest, id);
      return [id, {
        label: piece.label, ...(piece.description ? { description: piece.description } : {}), form: piece.form, seed: piece.seed,
        individuals: formIndividuals(manifest, piece.form), levels: resolved.levels,
        parameters: manifest.parameters.filter((spec) => appliesTo(spec, piece.form)).map((spec) => ({
          ...spec, ...(Object.hasOwn(resolved.params, spec.key) ? { value: resolved.params[spec.key] } : {}),
        })),
      }];
    })),
  };
}
