// The Greyhaven Outpost house family (#1004, docs/outpost-house-recipe.md): one family of timber-framed houses over the
// Outpost kit's authored modules (docs/outpost-kit.md), built as components (src/component-builds.ts) so a designer
// changes one aspect and keeps the rest. This module is the family's data and its pure steps, with no Blender and no
// glTF: the typed parameter manifest (assets/recipes/outpost-house.json) and its validation, the structural plan
// (footprint, roofline, elevations, chimney: which module goes where), the collision proxies over a plan, and the
// asset-operation descriptors of every component, which workflow-editor offers as nodes. The Blender components and the
// assemblies are scripts/outpost-house-components.ts.
import { canonicalJson } from "./canonical.js";
import { componentSeed } from "./component-builds.js";
import { createAssetOperationDescriptor, type AssetOperationDescriptor } from "./operations.js";

export const OUTPOST_HOUSE_FAMILY = "outpost-house";
export const OUTPOST_HOUSE_RECIPE_SCHEMA = "outpost-house-recipe-v1";
export const OUTPOST_HOUSE_PLAN_SCHEMA = "outpost-house-plan-v1";
/** The manifest, repository-relative. */
export const OUTPOST_HOUSE_MANIFEST = "assets/recipes/outpost-house.json";

export const HOUSE_SIDES = ["front", "back", "left", "right"] as const;
export type HouseSide = (typeof HOUSE_SIDES)[number];
export const HOUSE_ROOFLINES = ["eaves-front", "gable-front"] as const;
export type HouseRoofline = (typeof HOUSE_ROOFLINES)[number];
/** The wall modules an elevation lays, left to right as seen from outside. */
export const ELEVATION_MODULES = ["wall", "wall-half", "wall-window", "wall-door", "wall-hearth"] as const;
export type ElevationModule = (typeof ELEVATION_MODULES)[number];
/** An elevation: its modules left to right as seen from outside, or how many windows (and a door) to place by seed. */
export type Elevation = ElevationModule[] | { windows: number; door?: boolean };
/** The components that read the manifest's parameters. */
export const HOUSE_PARAMETER_OWNERS = ["plan", "materials"] as const;
export type HouseParameterOwner = (typeof HOUSE_PARAMETER_OWNERS)[number];

// The kit's grid (adapters/blender/outpost.py: MODULE, SPAN, WIDE_SPAN, WIDTHS, DOOR, LEAF, CHIMNEY_FOOT).
const MODULE = 2;
const SPAN = 6;
const WIDE_SPAN = 7;
const WIDTHS: Record<string, number> = { "wall-half": 1, "wall-hearth": 3, "foundation-half": 1 };
const DOOR = { x0: -0.6, x1: 0.6 };
// The ordinary wall's room-side stone is the exterior plinth in the attached
// workroom. Seat the floor 2 mm under its face and keep the socle below the
// partition, clear of the terrain opening for the boards (outpost.py: SOCLE).
const WORKROOM_FLOOR_INSET = 0.008;
const SOCLE_PROJECTION = 0.08;
const FLOOR_CUT_CLEARANCE = 0.002;
const LEAF = { width: 1.16, z: -0.12 };
/** Half the chimney's foot: an outside chimney stands over x -0.6..0.6 of its gable. */
const CHIMNEY_HALF_WIDTH = 0.6;
/** A partition leaves rooms at least this deep either side. */
const ROOM_MIN = 3;
const OPENINGS = new Set<string>(["wall-window", "wall-door"]);
const width = (module: string) => WIDTHS[module] ?? MODULE;

// ---------------------------------------------------------------------------------------------------- the manifest

interface ParamBase {
  /** A dotted key into a variant's parameters: `length`, `elevations.front`, `palette.planks`. */
  key: string; label: string; help: string;
  /** The component that reads it; an edit reruns that component and what depends on it, nothing else. */
  component: HouseParameterOwner;
}
/** A parameter's descriptor, as the Material Studio's ParamSpec with its owner, unit and the elevation kind. */
export type HouseParamSpec =
  | (ParamBase & { kind: "number"; min: number; max: number; step: number; default: number | null; unit?: string; nullable?: boolean })
  | (ParamBase & { kind: "choice"; options: string[]; default: string })
  | (ParamBase & { kind: "colour"; default: string })
  | (ParamBase & { kind: "elevation"; modules: ElevationModule[]; maxWindows: number; default: Elevation });

export interface HouseSeedGroup { id: string; label: string; help: string; components: HouseParameterOwner[]; default: number }
export interface HouseVariant {
  label: string; description: string;
  /** Values by parameter key; a key left out takes its default. */
  params: Record<string, unknown>;
  seeds?: Record<string, number>;
}
export interface OutpostHouseManifest {
  schema: typeof OUTPOST_HOUSE_RECIPE_SCHEMA;
  family: typeof OUTPOST_HOUSE_FAMILY;
  label: string;
  description: string;
  /** Generation semantics: part of every sub-seed, bumped when the same parameters would build something else. */
  version: number;
  kit: { release: string; recipe: string; geometry: string };
  seedGroups: HouseSeedGroup[];
  parameters: HouseParamSpec[];
  variants: Record<string, HouseVariant>;
}

const TOKEN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HEX = /^#[0-9a-f]{6}$/;
const SEED_MAX = 2 ** 31 - 1;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const same = (a: unknown, b: unknown) => canonicalJson(a as never) === canonicalJson(b as never);

class ManifestError extends Error {
  constructor(at: string, message: string) { super(`${at}: ${message}`); this.name = "OutpostHouseManifestError"; }
}

function exactKeys(value: Record<string, unknown>, required: string[], optional: string[], at: string) {
  for (const key of required) if (!Object.hasOwn(value, key)) throw new ManifestError(at, `missing '${key}'`);
  for (const key of Object.keys(value)) if (!required.includes(key) && !optional.includes(key)) throw new ManifestError(`${at}.${key}`, "is not a known field");
}

function text(value: unknown, at: string) {
  if (typeof value !== "string" || !value.trim()) throw new ManifestError(at, "must be a non-empty string");
  return value;
}

/** A value of `spec`, or the reason it is not one. */
function checkValue(spec: HouseParamSpec, value: unknown, at: string): void {
  switch (spec.kind) {
    case "number": {
      if (value === null && spec.nullable) return;
      if (typeof value !== "number" || !Number.isFinite(value)) throw new ManifestError(at, `must be a number${spec.nullable ? " or null" : ""}`);
      if (value < spec.min) throw new ManifestError(at, `${value} is below the minimum ${spec.min}`);
      if (value > spec.max) throw new ManifestError(at, `${value} is above the maximum ${spec.max}`);
      const steps = (value - spec.min) / spec.step;
      if (Math.abs(steps - Math.round(steps)) > 1e-9) throw new ManifestError(at, `${value} is not on the ${spec.step} step from ${spec.min}`);
      return;
    }
    case "choice":
      if (typeof value !== "string" || !spec.options.includes(value)) throw new ManifestError(at, `must be one of ${spec.options.join(", ")}`);
      return;
    case "colour":
      if (typeof value !== "string" || !HEX.test(value)) throw new ManifestError(at, "must be a #rrggbb sRGB colour (lowercase)");
      return;
    case "elevation":
      if (Array.isArray(value)) {
        if (!value.length) throw new ManifestError(at, "lists no modules");
        value.forEach((module, index) => {
          if (typeof module !== "string" || !spec.modules.includes(module as ElevationModule)) throw new ManifestError(`${at}[${index}]`, `must be one of ${spec.modules.join(", ")}`);
        });
        return;
      }
      if (!isObject(value)) throw new ManifestError(at, "must list modules or be { windows, door? }");
      exactKeys(value, ["windows"], ["door"], at);
      if (!Number.isInteger(value.windows) || (value.windows as number) < 0 || (value.windows as number) > spec.maxWindows) throw new ManifestError(`${at}.windows`, `must be an integer 0..${spec.maxWindows}`);
      if (value.door !== undefined && typeof value.door !== "boolean") throw new ManifestError(`${at}.door`, "must be a boolean");
      return;
  }
}

function checkSpec(value: unknown, at: string): HouseParamSpec {
  if (!isObject(value)) throw new ManifestError(at, "must be an object");
  const base = ["key", "label", "help", "component", "kind", "default"];
  const kind = value.kind;
  if (kind === "number") exactKeys(value, [...base, "min", "max", "step"], ["unit", "nullable"], at);
  else if (kind === "choice") exactKeys(value, [...base, "options"], [], at);
  else if (kind === "colour") exactKeys(value, base, [], at);
  else if (kind === "elevation") exactKeys(value, [...base, "modules", "maxWindows"], [], at);
  else throw new ManifestError(`${at}.kind`, "must be number, choice, colour or elevation");
  if (typeof value.key !== "string" || !/^(?:entryProfile|[a-z]+(?:\.[a-z]+)?)$/.test(value.key)) throw new ManifestError(`${at}.key`, "must be a lowercase key, at most one dot");
  text(value.label, `${at}.label`);
  text(value.help, `${at}.help`);
  if (!(HOUSE_PARAMETER_OWNERS as readonly unknown[]).includes(value.component)) throw new ManifestError(`${at}.component`, `must be one of ${HOUSE_PARAMETER_OWNERS.join(", ")}`);
  if (kind === "number") {
    for (const field of ["min", "max", "step"]) if (typeof value[field] !== "number" || !Number.isFinite(value[field])) throw new ManifestError(`${at}.${field}`, "must be a number");
    if (!((value.step as number) > 0) || (value.min as number) > (value.max as number)) throw new ManifestError(at, "needs min <= max and a positive step");
    if (value.nullable !== undefined && value.nullable !== true) throw new ManifestError(`${at}.nullable`, "is true or left out");
  }
  if (kind === "choice" && (!Array.isArray(value.options) || !value.options.length || !value.options.every((o) => typeof o === "string" && TOKEN.test(o)))) {
    throw new ManifestError(`${at}.options`, "must list lowercase tokens");
  }
  if (kind === "elevation") {
    if (!Array.isArray(value.modules) || !value.modules.every((m) => (ELEVATION_MODULES as readonly unknown[]).includes(m))) throw new ManifestError(`${at}.modules`, `must list modules of ${ELEVATION_MODULES.join(", ")}`);
    if (!Number.isInteger(value.maxWindows) || (value.maxWindows as number) < 0) throw new ManifestError(`${at}.maxWindows`, "must be a whole number");
  }
  const spec = value as unknown as HouseParamSpec;
  checkValue(spec, value.default, `${at}.default`);
  return spec;
}

/**
 * The manifest, validated: unknown fields, parameters, seed groups and values, out-of-range and off-step numbers,
 * unknown choices and modules all fail with the offending JSON path, before any component runs. Every variant is
 * also planned, so a variant the kit cannot build (modules that do not fill a wall, a chimney before a window) fails
 * here too.
 */
export function validateOutpostHouseManifest(value: unknown): OutpostHouseManifest {
  if (!isObject(value)) throw new ManifestError("$", "must be an object");
  exactKeys(value, ["schema", "family", "label", "description", "version", "kit", "seedGroups", "parameters", "variants"], [], "$");
  if (value.schema !== OUTPOST_HOUSE_RECIPE_SCHEMA) throw new ManifestError("$.schema", `must be ${OUTPOST_HOUSE_RECIPE_SCHEMA}`);
  if (value.family !== OUTPOST_HOUSE_FAMILY) throw new ManifestError("$.family", `must be ${OUTPOST_HOUSE_FAMILY}`);
  text(value.label, "$.label");
  text(value.description, "$.description");
  if (!Number.isInteger(value.version) || (value.version as number) < 1) throw new ManifestError("$.version", "must be a positive integer");
  if (!isObject(value.kit)) throw new ManifestError("$.kit", "must be an object");
  exactKeys(value.kit, ["release", "recipe", "geometry"], [], "$.kit");
  for (const field of ["release", "recipe", "geometry"]) text(value.kit[field], `$.kit.${field}`);
  if (!Array.isArray(value.parameters) || !value.parameters.length) throw new ManifestError("$.parameters", "must list parameters");
  const specs = value.parameters.map((spec, index) => checkSpec(spec, `$.parameters[${index}]`));
  const keys = specs.map((spec) => spec.key);
  const duplicate = keys.find((key, index) => keys.indexOf(key) !== index);
  if (duplicate) throw new ManifestError("$.parameters", `declares '${duplicate}' twice`);
  for (const required of PLAN_KEYS) if (!keys.includes(required)) throw new ManifestError("$.parameters", `must declare '${required}'`);
  for (const required of MATERIAL_KEYS) if (!keys.includes(required)) throw new ManifestError("$.parameters", `must declare '${required}'`);
  if (!Array.isArray(value.seedGroups)) throw new ManifestError("$.seedGroups", "must be a list");
  const groups = value.seedGroups.map((group, index) => {
    const at = `$.seedGroups[${index}]`;
    if (!isObject(group)) throw new ManifestError(at, "must be an object");
    exactKeys(group, ["id", "label", "help", "components", "default"], [], at);
    if (typeof group.id !== "string" || !TOKEN.test(group.id)) throw new ManifestError(`${at}.id`, "must be a lowercase token");
    text(group.label, `${at}.label`);
    text(group.help, `${at}.help`);
    if (!Array.isArray(group.components) || !group.components.length || !group.components.every((c) => (HOUSE_PARAMETER_OWNERS as readonly unknown[]).includes(c))) {
      throw new ManifestError(`${at}.components`, `must list components of ${HOUSE_PARAMETER_OWNERS.join(", ")}`);
    }
    checkSeed(group.default, `${at}.default`);
    return group as unknown as HouseSeedGroup;
  });
  if (!same(groups.map((g) => g.id).sort(), [...SEED_GROUPS].sort())) throw new ManifestError("$.seedGroups", `must declare exactly ${SEED_GROUPS.join(", ")}`);
  if (!isObject(value.variants) || !Object.keys(value.variants).length) throw new ManifestError("$.variants", "must name variants");
  const manifest = value as unknown as OutpostHouseManifest;
  for (const [id, variant] of Object.entries(value.variants)) {
    const at = `$.variants.${id}`;
    if (!TOKEN.test(id)) throw new ManifestError(at, "variant ids are lowercase tokens");
    if (!isObject(variant)) throw new ManifestError(at, "must be an object");
    exactKeys(variant, ["label", "description", "params"], ["seeds"], at);
    text(variant.label, `${at}.label`);
    text(variant.description, `${at}.description`);
    if (!isObject(variant.params)) throw new ManifestError(`${at}.params`, "must be an object");
    if (variant.seeds !== undefined && !isObject(variant.seeds)) throw new ManifestError(`${at}.seeds`, "must be an object");
    try {
      planOutpostHouse(manifest, resolveOutpostHouse(manifest, { variant: id }));
    } catch (error) {
      if (error instanceof ManifestError) throw error;
      throw new ManifestError(at, error instanceof Error ? error.message : String(error));
    }
  }
  return manifest;
}

function checkSeed(value: unknown, at: string) {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > SEED_MAX) throw new ManifestError(at, `must be an integer seed 0..${SEED_MAX}`);
}

/** The keys the plan and the materials read: the recipe's contract with the manifest. */
const PLAN_KEYS = ["attachment", "entryProfile", "flooring", "roofline", "length", "span", "elevations.front", "elevations.back", "elevations.left", "elevations.right", "chimney", "doorway", "partition"] as const;
const MATERIAL_KEYS = ["roof", "wear", "palette.plaster", "palette.timber", "palette.planks"] as const;
export const SEED_GROUPS = ["layout"] as const;
export type HouseSeedGroupId = (typeof SEED_GROUPS)[number];

/** What a parameter listing gives a tool: every parameter's descriptor, the seed groups and the variants' ids. */
export function outpostHouseParameters(manifest: OutpostHouseManifest) {
  return {
    schema: "outpost-house-parameters-v1", family: manifest.family, version: manifest.version,
    parameters: manifest.parameters, seedGroups: manifest.seedGroups,
    variants: Object.fromEntries(Object.entries(manifest.variants).map(([id, variant]) => [id, { label: variant.label, description: variant.description }])),
  };
}

// ---------------------------------------------------------------------------------------------------- requests

/** A house to build: a manifest variant (or the defaults), with parameter edits and seed overrides on top. */
export interface OutpostHouseRequest {
  variant?: string;
  /** Values by parameter key, over the variant's. */
  set?: Record<string, unknown>;
  seeds?: Partial<Record<HouseSeedGroupId, number>>;
}
export interface ResolvedOutpostHouse {
  /** Every parameter's value, by key, sorted. */
  params: Record<string, unknown>;
  seeds: Record<HouseSeedGroupId, number>;
}

/** Fill a request from its variant and the defaults; every value is checked against its descriptor. */
export function resolveOutpostHouse(manifest: OutpostHouseManifest, request: OutpostHouseRequest = {}): ResolvedOutpostHouse {
  const variant = request.variant === undefined ? undefined : manifest.variants[request.variant];
  if (request.variant !== undefined && !variant) throw new Error(`no outpost house variant '${request.variant}'`);
  const at = request.variant === undefined ? "$.request" : `$.variants.${request.variant}`;
  const specs = new Map(manifest.parameters.map((spec) => [spec.key, spec]));
  for (const [source, values] of [[`${at}.params`, variant?.params ?? {}], ["$.request.set", request.set ?? {}]] as const) {
    for (const [key, value] of Object.entries(values)) {
      const spec = specs.get(key);
      if (!spec) throw new ManifestError(`${source}.${key}`, "is not a parameter of the family");
      checkValue(spec, value, `${source}.${key}`);
    }
  }
  const pick = (key: string, fallback: unknown) => request.set && Object.hasOwn(request.set, key) ? request.set[key]
    : variant && Object.hasOwn(variant.params, key) ? variant.params[key] : fallback;
  const params = Object.fromEntries(manifest.parameters.map((spec): [string, unknown] => [spec.key, structuredClone(pick(spec.key, spec.default))])
    .sort(([a], [b]) => (a < b ? -1 : 1)));
  const seeds = {} as Record<HouseSeedGroupId, number>;
  for (const group of manifest.seedGroups) {
    const value = request.seeds?.[group.id as HouseSeedGroupId] ?? variant?.seeds?.[group.id] ?? group.default;
    checkSeed(value, `${at}.seeds.${group.id}`);
    seeds[group.id as HouseSeedGroupId] = value;
  }
  for (const key of Object.keys(request.seeds ?? {})) if (!(SEED_GROUPS as readonly string[]).includes(key)) throw new ManifestError(`$.request.seeds.${key}`, "is not a seed group");
  for (const key of Object.keys(variant?.seeds ?? {})) if (!(SEED_GROUPS as readonly string[]).includes(key)) throw new ManifestError(`${at}.seeds.${key}`, "is not a seed group");
  return { params, seeds };
}

/** The parameters (and seed groups) one component reads, by the manifest's ownership. */
export function componentParameters(manifest: OutpostHouseManifest, resolved: ResolvedOutpostHouse, component: HouseParameterOwner) {
  const params = Object.fromEntries(manifest.parameters.filter((spec) => spec.component === component).map((spec) => [spec.key, resolved.params[spec.key]]));
  const seeds = Object.fromEntries(manifest.seedGroups.filter((group) => group.components.includes(component)).map((group) => [group.id, resolved.seeds[group.id as HouseSeedGroupId]]));
  return { params, seeds };
}

/** The material component's arguments: the roofing, the wear and the palette. */
export function outpostHouseMaterials(manifest: OutpostHouseManifest, resolved: ResolvedOutpostHouse) {
  const { params } = componentParameters(manifest, resolved, "materials");
  return {
    roof: params.roof as "shingle" | "slate", wear: params.wear as number,
    palette: { plaster: params["palette.plaster"] as string, timber: params["palette.timber"] as string, planks: params["palette.planks"] as string },
  };
}

// ---------------------------------------------------------------------------------------------------- the plan

type HouseAttachment = "side-porch" | "side-workroom";
export type PlanItem = { key: string; translation: number[]; yawDegrees: number; scale?: [number, number, number]; attachment?: HouseAttachment; entry?: "recess" };
export type PlanFooting = { module: string; translation: number[]; yawDegrees: number; scale?: [number, number, number]; attachment?: HouseAttachment; entry?: "recess" };
export interface OutpostHousePlan {
  schema: typeof OUTPOST_HOUSE_PLAN_SCHEMA;
  family: typeof OUTPOST_HOUSE_FAMILY;
  version: number;
  roofline: HouseRoofline;
  footprint: { width: number; depth: number; outline?: number[][]; enclosedOutline?: number[][] };
  floor?: { material: "planks"; top: number; wallInset: number; returnInset: number; workroomInset?: number; grain: "+X"; outline: number[][]; tiles: { translation: number[]; scale: [number, number, number] }[] };
  entry?: { depth: number; left: number; right: number; facadeZ: number; threshold: number[]; outerThreshold: number[] };
  porch?: { side: "left" | "right"; bounds: [number, number, number, number]; eaveHeight: number; ridgeHeight: number; supports: number[][] };
  workroom?: { side: "left" | "right"; bounds: [number, number, number, number]; eaveHeight: number; ridgeHeight: number; passage: number[] };
  /** The ridge frame the kit's compositions use: length along the ridge, span, the building's yaw. */
  frame: { length: number; span: number; yaw: number };
  /** Each side's modules, left to right as seen from outside, after the layout seed placed any counted windows. */
  elevations: Record<HouseSide, ElevationModule[]>;
  chimney: HouseSide;
  doorway: "leaf" | "open";
  partition: number | null;
  /** The kit's composition items (docs/outpost-kit.md#compositions) without their roofing variant. */
  items: PlanItem[];
  foundations: PlanFooting[];
  steps: { translation: number[]; yawDegrees: number }[];
  /** The authored modules the items use, sorted. */
  parts: string[];
}

/** Python's round(x, 6): the nearest 6-decimal value to the exact double (ties never arise on this grid). */
const r6 = (value: number) => { const r = Number(value.toFixed(6)); return r === 0 ? 0 : r; };
const yawPoint = (p: readonly number[], degrees: number): number[] => {
  const a = (degrees * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [p[0]! * c + p[2]! * s, p[1]!, -p[0]! * s + p[2]! * c];
};
/** Python's ((yaw + building + 180) % 360) - 180, rounded: a floored modulo. */
const wrapYaw = (degrees: number) => r6((((degrees + 180) % 360) + 360) % 360 - 180);

function layout(modules: readonly string[], length: number, what: string) {
  const total = modules.reduce((sum, module) => sum + width(module), 0);
  if (Math.abs(total - length) > 1e-9) throw new Error(`${what}: ${modules.join(", ")} make ${total} m, not the wall's ${length} m`);
  let x = -length / 2;
  return modules.map((module) => { const w = width(module); const centre = x + w / 2; x += w; return { module, centre, x0: centre - w / 2, x1: centre + w / 2 }; });
}

type RidgeSide = "front" | "back" | "left" | "right";
/**
 * The kit's `composition` (adapters/blender/outpost.py), ported line for line: a ridge-frame building, `length` along
 * X, its eave walls `front` (+Z) and `back`, its gable walls `right` (+X) and `left`, turned by `buildingYaw`. Every
 * item is the kit's `{ key, translation, yawDegrees }` without its roofing variant. Checked against the kit's own
 * compositions (test/blender/outpost-house).
 */
export function ridgeComposition({ length, sides, doorSide, chimneySide, buildingYaw, wide, hangDoor, inside = [] }: {
  length: number; sides: Record<RidgeSide, readonly string[]>; doorSide: RidgeSide; chimneySide: RidgeSide; buildingYaw: number;
  wide: boolean; hangDoor: boolean; inside?: { part: string; translation: number[]; yaw: number }[];
}): PlanItem[] {
  const span = wide ? WIDE_SPAN : SPAN, halfSpan = span / 2, suffix = wide ? "-wide" : "";
  const items: { key: string; translation: number[]; yawDegrees: number }[] = [];
  const add = (key: string, translation: number[], yaw: number) => items.push({ key: `outpost.kit.${key}`, translation, yawDegrees: yaw });
  const order: [RidgeSide, number[], number, number][] = [
    ["front", [0, 0, halfSpan], 0, length], ["back", [0, 0, -halfSpan], 180, length],
    ["right", [length / 2, 0, 0], 90, span], ["left", [-length / 2, 0, 0], -90, span],
  ];
  let door: [number[], number] | undefined;
  for (const [name, origin, yaw, run] of order) {
    for (const { module, centre } of layout(sides[name], run, `the ${name} wall`)) {
      const local = yawPoint([centre, 0, 0], yaw);
      const t = [local[0]! + origin[0]!, 0, local[2]! + origin[2]!];
      add(module, t, yaw);
      if (module === "wall-door" && name === doorSide && hangDoor) {
        const hinge = yawPoint([DOOR.x0 + (DOOR.x1 - DOOR.x0 - LEAF.width) / 2, 0.01, LEAF.z], yaw);
        door = [[t[0]! + hinge[0]!, hinge[1]!, t[2]! + hinge[2]!], yaw];
      }
    }
    if (name === "right" || name === "left") add(`gable${suffix}`, origin, yaw);
    if (name === chimneySide) add("chimney", origin, yaw);
  }
  if (door) add("door", door[0], door[1]);
  for (const { part, translation, yaw } of inside) add(part, translation, yaw);
  for (const [x, z, yaw] of [[length / 2, halfSpan, 0], [-length / 2, halfSpan, -90], [-length / 2, -halfSpan, 180], [length / 2, -halfSpan, 90]] as const) add("corner", [x, 0, z], yaw);
  if (wide && length % MODULE) throw new Error("the wide roof has no half section: a wide house is whole 2 m modules long");
  const roofs = [...Array.from({ length: Math.floor(length / MODULE) }, () => `roof${suffix}`), ...(length % MODULE ? ["roof-half"] : [])];
  let x = -length / 2;
  for (const module of roofs) {
    const w = module === "roof-half" ? MODULE / 2 : MODULE;
    add(module, [x + w / 2, 0, 0], 0);
    x += w;
  }
  add(`roof${suffix}-verge`, [length / 2, 0, 0], 0);
  add(`roof${suffix}-verge`, [-length / 2, 0, 0], 180);
  return items.map((item) => {
    const t = yawPoint(item.translation, buildingYaw);
    return { key: item.key, translation: [r6(t[0]!), r6(t[1]!), r6(t[2]!)], yawDegrees: wrapYaw(item.yawDegrees + buildingYaw) };
  });
}

/** The kit's `footings` (adapters/blender/outpost.py), ported: a socle under every footprint edge and corner, one round the chimney, the steps at the door. */
export function ridgeFootings(frame: { length: number; span: number; yaw: number }, items: readonly PlanItem[]): { foundations: PlanFooting[]; steps: { translation: number[]; yawDegrees: number }[] } {
  const { length, span, yaw: buildingYaw } = frame;
  const out: PlanFooting[] = [];
  for (const [origin, yaw, run] of [[[0, 0, span / 2], 0, length], [[0, 0, -span / 2], 180, length], [[length / 2, 0, 0], 90, span], [[-length / 2, 0, 0], -90, span]] as const) {
    const modules = [...Array.from({ length: Math.floor(run / MODULE) }, () => "foundation"), ...(run % MODULE ? ["foundation-half"] : [])];
    for (const { module, centre } of layout(modules, run, "the footings")) {
      const t = yawPoint([centre, 0, 0], yaw);
      out.push({ module, translation: [t[0]! + origin[0]!, 0, t[2]! + origin[2]!], yawDegrees: yaw });
    }
  }
  for (const [x, z, yaw] of [[length / 2, span / 2, 0], [-length / 2, span / 2, -90], [-length / 2, -span / 2, 180], [length / 2, -span / 2, 90]] as const) {
    out.push({ module: "foundation-corner", translation: [x, 0, z], yawDegrees: yaw });
  }
  const placed = out.map((item) => {
    const t = yawPoint(item.translation, buildingYaw);
    return { module: item.module, translation: [r6(t[0]!), r6(t[1]!), r6(t[2]!)], yawDegrees: wrapYaw(item.yawDegrees + buildingYaw) };
  });
  placed.push(...items.filter((item) => item.key === "outpost.kit.chimney").map((item) => ({ module: "foundation-chimney", translation: item.translation, yawDegrees: item.yawDegrees })));
  const door = items.find((item) => item.key === "outpost.kit.wall-door");
  if (!door) throw new Error("a house has a wall-door");
  return { foundations: placed, steps: [{ translation: door.translation, yawDegrees: door.yawDegrees }] };
}

/** The ridge-frame wall each side of the house is, by roofline: eaves-front houses face their eave, gable-front ones their gable (the building turned -90°). */
const RIDGE_SIDE: Record<HouseRoofline, Record<HouseSide, RidgeSide>> = {
  "eaves-front": { front: "front", back: "back", left: "left", right: "right" },
  "gable-front": { front: "right", back: "left", left: "front", right: "back" },
};
const ROOFLINE_YAW: Record<HouseRoofline, number> = { "eaves-front": 0, "gable-front": -90 };
const isGable = (roofline: HouseRoofline, side: HouseSide) => RIDGE_SIDE[roofline][side] === "left" || RIDGE_SIDE[roofline][side] === "right";

/** The modules of an elevation of `run` metres with `windows` windows (and a door): every arrangement, balanced ones first. */
export function elevationCandidates(run: number, windows: number, door: boolean, keepClear: boolean): ElevationModule[][] {
  const slots = Math.floor(run / MODULE), half = run % MODULE !== 0;
  if (Math.abs(slots * MODULE + (half ? 1 : 0) - run) > 1e-9) throw new Error(`a ${run} m wall is not on the 1 m grid`);
  const openings = windows + (door ? 1 : 0);
  if (openings > slots) return [];
  const out = new Map<string, ElevationModule[]>();
  const fill = (prefix: ElevationModule[], left: number, windowsLeft: number, doorLeft: boolean) => {
    if (!left) {
      if (windowsLeft || doorLeft) return;
      const positions = half ? Array.from({ length: slots + 1 }, (_, at) => at) : [-1];
      for (const at of positions) {
        const modules = at < 0 ? [...prefix] : [...prefix.slice(0, at), "wall-half" as const, ...prefix.slice(at)];
        out.set(modules.join(","), modules);
      }
      return;
    }
    if (windowsLeft) fill([...prefix, "wall-window"], left - 1, windowsLeft - 1, doorLeft);
    if (doorLeft) fill([...prefix, "wall-door"], left - 1, windowsLeft, false);
    if (left > windowsLeft + (doorLeft ? 1 : 0)) fill([...prefix, "wall"], left - 1, windowsLeft, doorLeft);
  };
  fill([], slots, windows, door);
  const clear = [...out.values()].filter((modules) => !keepClear || !blocksChimney(modules, run));
  const shape = (modules: ElevationModule[]) => modules.map((m) => (OPENINGS.has(m) ? "o" : m === "wall-half" ? "h" : "w"));
  const balanced = clear.filter((modules) => { const s = shape(modules); return s.join() === [...s].reverse().join(); });
  return (balanced.length ? balanced : clear).sort((a, b) => (a.join() < b.join() ? -1 : 1));
}

/** Whether a window or door of `modules` on a gable of `run` metres lies behind an outside chimney (x -0.6..0.6). */
function blocksChimney(modules: readonly string[], run: number) {
  return layout(modules, run, "the chimney's wall").some(({ module, x0, x1 }) => OPENINGS.has(module) && x0 < CHIMNEY_HALF_WIDTH && x1 > -CHIMNEY_HALF_WIDTH);
}

function addSideWorkroom(footprint: OutpostHousePlan["footprint"], chimney: HouseSide, items: PlanItem[],
  foundations: PlanFooting[], entry: OutpostHousePlan["entry"], planked: boolean): NonNullable<OutpostHousePlan["workroom"]> {
  const side = chimney === "right" ? "left" : "right";
  const sign = side === "right" ? 1 : -1;
  const wall = sign * footprint.width / 2;
  const yaw = sign * 90;
  const end = wall + sign * 3;
  const bays = items.filter((item) => item.translation[0] === wall && item.yawDegrees === yaw
    && (item.key === "outpost.kit.wall" || item.key === "outpost.kit.wall-window"))
    .sort((a, b) => a.translation[2]! - b.translation[2]!);
  const bay = bays.find((item, index) => {
    const next = bays[index + 1];
    return next && next.translation[2]! - item.translation[2]! === 2
      && (!entry || next.translation[2]! + 1 <= entry.facadeZ - entry.depth);
  });
  if (!bay) throw new Error("the side workroom needs two adjoining full bays clear of the front recess");
  const next = bays[bays.indexOf(bay) + 1]!;
  const z0 = bay.translation[2]! - 1, z1 = next.translation[2]! + 1, centreZ = (z0 + z1) / 2;
  const attachment = "side-workroom";
  // The original wall becomes the shared partition. Its opening and
  // foundations remain at the main floor height.
  bay.key = "outpost.kit.wall-door";
  bay.attachment = attachment;
  next.key = "outpost.kit.wall";
  const passageZ = bay.translation[2]!;
  const aperture = [passageZ + DOOR.x0, passageZ + DOOR.x1] as const;
  const bearingX = planked ? r6(wall - sign * (SOCLE_PROJECTION - WORKROOM_FLOOR_INSET + FLOOR_CUT_CLEARANCE)) : wall;
  const bands = planked
    ? [[-Infinity, z0, false], [z0, aperture[0] - FLOOR_CUT_CLEARANCE, true],
      [aperture[1] + FLOOR_CUT_CLEARANCE, z1, true], [z1, Infinity, false]] as const
    : [[-Infinity, aperture[0], true], [aperture[1], Infinity, true]] as const;
  const limits = planked ? [z0, z1] : aperture;
  for (let i = foundations.length - 1; i >= 0; i--) {
    const footing = foundations[i]!;
    if (footing.translation[0] !== wall || footing.yawDegrees !== yaw
        || (footing.module !== "foundation" && footing.module !== "foundation-half")) continue;
    const half = width(footing.module) / 2;
    const middle = footing.translation[2]!;
    const lower = middle - half, upper = middle + half;
    if (upper <= limits[0]! || lower >= limits[1]!) continue;
    // Stock socles and wall bays have different joints on half-metre grids.
    // Clip each stock interval at the attachment and the actual aperture.
    const segments: PlanFooting[] = [];
    for (const [start, end, inside] of bands) {
      const a = Math.max(start, lower), b = Math.min(end, upper);
      if (b - a <= 1e-8) continue;
      const module = b - a > 1 ? "foundation" : "foundation-half";
      const stockWidth = width(module);
      segments.push({ ...footing, module, translation: [inside ? bearingX : wall, 0, r6((a + b) / 2)],
        ...(Math.abs(b - a - stockWidth) > 1e-8 ? { scale: [r6((b - a) / stockWidth), 1, 1] } : {}),
        ...(inside ? { attachment } : {}) });
    }
    foundations.splice(i, 1, ...segments);
  }
  const eaveHeight = 2.7;
  const wallScale = eaveHeight / 3.6;
  const roofScale = 0.35;
  const roofBase = r6(eaveHeight - 3.6 * roofScale);
  const roomSpan = (z1 - z0) / SPAN;
  const edges = [
    { centre: [end, 0, centreZ], yaw, width: 4, modules: ["wall-window", "wall"] },
    { centre: [(wall + end) / 2, 0, z0], yaw: 180, width: 3, modules: ["wall", "wall-half"] },
    { centre: [(wall + end) / 2, 0, z1], yaw: 0, width: 3, modules: ["wall", "wall-half"] },
  ];
  for (const edge of edges) {
    for (const { module, centre } of layout(edge.modules, edge.width, "the workroom wall")) {
      const local = yawPoint([centre, 0, 0], edge.yaw);
      const translation = edge.centre.map((value, i) => r6(value + local[i]!));
      items.push({ key: `outpost.kit.${module}`, translation, yawDegrees: edge.yaw,
        scale: [1, wallScale, 1], attachment });
      foundations.push({ module: module === "wall-half" ? "foundation-half" : "foundation",
        translation, yawDegrees: edge.yaw, attachment });
    }
  }
  for (const [z, turn] of [[z0, sign > 0 ? 90 : 180], [z1, sign > 0 ? 0 : -90]] as const) {
    const translation = [end, 0, z];
    items.push({ key: "outpost.kit.corner", translation, yawDegrees: turn, scale: [1, wallScale, 1], attachment });
    foundations.push({ module: "foundation-corner", translation, yawDegrees: turn, attachment });
  }
  for (const [part, x] of [["roof", wall + sign], ["roof-half", wall + sign * 2.5], ["roof-verge", end]] as const) {
    items.push({ key: `outpost.kit.${part}`, translation: [x, roofBase, centreZ],
      yawDegrees: sign > 0 ? 0 : 180, scale: [1, roofScale, roomSpan], attachment });
  }
  items.push({ key: "outpost.kit.gable", translation: [end, roofBase, centreZ], yawDegrees: yaw,
    scale: [roomSpan, roofScale, 1], attachment });
  return { side, bounds: [Math.min(wall, end), z0, Math.max(wall, end), z1],
    eaveHeight, ridgeHeight: r6(roofBase + 5.52 * roofScale), passage: [...bay.translation] };
}

/** Insert a connected projection into one edge of a counterclockwise enclosure. */
function extendSide(outline: number[][], wall: number, lower: number, upper: number, projection: number[][]): number[][] {
  const result: number[][] = [];
  let inserted = false;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!, b = outline[(i + 1) % outline.length]!;
    result.push(a);
    if (a[0] !== wall || b[0] !== wall || Math.min(a[1]!, b[1]!) > lower || Math.max(a[1]!, b[1]!) < upper) continue;
    result.push(...(a[1]! < b[1]! ? projection : [...projection].reverse()));
    inserted = true;
  }
  if (!inserted) throw new Error("the side workroom does not meet the house enclosure");
  return result.filter((point, index) => {
    const previous = result[(index + result.length - 1) % result.length]!;
    return previous[0] !== point[0] || previous[1] !== point[1];
  });
}

/**
 * The structural plan of a resolved house: its frame, every side's modules (a counted side placed by the `layout`
 * seed group: a sub-seed per side from componentSeed, so reseeding moves only the counted sides' windows), the kit's
 * composition items, footings and steps. Unsupported combinations fail closed, naming what is wrong:
 * modules that do not fill a wall, a wide house of odd length, no door or one off the front, a chimney on an eave or
 * before an opening, a hearth away from the chimney or off its centre, a partition outside a wide house or off the
 * eave walls' joints.
 */
export function planOutpostHouse(manifest: Pick<OutpostHouseManifest, "version">, resolved: Pick<ResolvedOutpostHouse, "params" | "seeds">): OutpostHousePlan {
  const p = resolved.params;
  const roofline = p.roofline as HouseRoofline, length = p.length as number, span = p.span as number;
  const chimney = p.chimney as HouseSide, doorway = p.doorway as "leaf" | "open", partition = p.partition as number | null;
  if (!HOUSE_ROOFLINES.includes(roofline)) throw new Error(`roofline must be one of ${HOUSE_ROOFLINES.join(", ")}`);
  if (span !== SPAN && span !== WIDE_SPAN) throw new Error(`the kit's roofs span ${SPAN} or ${WIDE_SPAN} m, not ${span}`);
  if (span === WIDE_SPAN && length % MODULE) throw new Error(`a ${WIDE_SPAN} m span takes the wide roof, which has no half section: its length must be even, not ${length} m`);
  if (!isGable(roofline, chimney)) throw new Error(`the chimney stands against a gable wall: a ${roofline} house's gables are its ${HOUSE_SIDES.filter((s) => isGable(roofline, s)).join(" and ")}, not its ${chimney}`);
  if (chimney === "front") throw new Error("the chimney cannot stand on the front: the door is there");
  const run = (side: HouseSide) => (isGable(roofline, side) ? span : length);
  const elevations = {} as Record<HouseSide, ElevationModule[]>;
  for (const side of HOUSE_SIDES) {
    const value = p[`elevations.${side}`] as Elevation;
    if (Array.isArray(value)) { elevations[side] = [...value]; continue; }
    if (value.door && side !== "front") throw new Error(`only the front has the door, not the ${side}`);
    let candidates = elevationCandidates(run(side), value.windows, !!value.door, side === chimney);
    if (side === "front" && p.entryProfile === "recessed") {
      // Prefer an internal bay, leaving a complete end wall on both sides.
      candidates = candidates.filter((modules) => modules[0] !== "wall-door" && modules.at(-1) !== "wall-door");
    }
    if (!candidates.length) throw new Error(`the ${side} wall (${run(side)} m) cannot hold ${value.windows} windows${value.door ? " and the door" : ""}${side === chimney ? " clear of the chimney" : ""}`);
    const seed = componentSeed({ recipe: OUTPOST_HOUSE_FAMILY, version: manifest.version, group: "layout", seed: resolved.seeds.layout, component: "plan", stream: side });
    elevations[side] = candidates[seed % candidates.length]!;
  }
  const doors = HOUSE_SIDES.flatMap((side) => elevations[side].filter((m) => m === "wall-door").map(() => side));
  if (doors.length !== 1 || doors[0] !== "front") throw new Error(`a house has one wall-door, on its front; this one has ${doors.length ? doors.join(", ") : "none"}`);
  for (const side of HOUSE_SIDES) {
    layout(elevations[side], run(side), `the ${side} wall`);
    const hearths = elevations[side].filter((m) => m === "wall-hearth").length;
    if (hearths && (side !== chimney || hearths > 1)) throw new Error(`a wall-hearth stands inside the chimney's wall (${chimney}), once; the ${side} wall has ${hearths}`);
    if (hearths && !layout(elevations[side], run(side), side).some(({ module, centre }) => module === "wall-hearth" && Math.abs(centre) < 1e-9)) {
      throw new Error(`the wall-hearth stands centred before the chimney on the ${side} wall`);
    }
  }
  if (blocksChimney(elevations[chimney], run(chimney))) throw new Error(`the chimney would stand before an opening of the ${chimney} wall (${elevations[chimney].join(", ")}): keep its middle 1.2 m solid`);
  const ridgeSides = {} as Record<RidgeSide, ElevationModule[]>;
  for (const side of HOUSE_SIDES) ridgeSides[RIDGE_SIDE[roofline][side]] = elevations[side];
  const inside: { part: string; translation: number[]; yaw: number }[] = [];
  if (partition !== null) {
    if (span !== WIDE_SPAN) throw new Error(`the partition-door spans the ${WIDE_SPAN} m wide house only`);
    if (Math.abs(partition) > length / 2 - ROOM_MIN + 1e-9) throw new Error(`a partition at ${partition} m leaves a room under ${ROOM_MIN} m deep`);
    const joints = (side: RidgeSide, sign: number) => layout(ridgeSides[side], length, side).slice(1).map(({ x0 }) => r6(sign * x0));
    if (!joints("front", 1).includes(r6(partition)) || !joints("back", -1).includes(r6(partition))) {
      throw new Error(`the partition stands on a module joint of both eave walls; ${partition} m is not one`);
    }
    inside.push({ part: "partition-door", translation: [partition, 0, 0], yaw: 90 });
  }
  const buildingYaw = ROOFLINE_YAW[roofline];
  const items = ridgeComposition({
    length, sides: ridgeSides, doorSide: RIDGE_SIDE[roofline].front, chimneySide: RIDGE_SIDE[roofline][chimney], buildingYaw,
    wide: span === WIDE_SPAN, hangDoor: doorway === "leaf", inside,
  });
  const frame = { length, span, yaw: buildingYaw };
  const { foundations, steps } = ridgeFootings(frame, items);
  let entry: OutpostHousePlan["entry"];
  if (p.entryProfile === "recessed") {
    // All plans are already in the entrance-facing (+Z) frame here.
    const door = items.find((item) => item.key === "outpost.kit.wall-door")!;
    const facadeZ = door.translation[2]!, centre = door.translation[0]!;
    const left = centre - 1, right = centre + 1;
    const frontWidth = roofline === "eaves-front" ? length : span;
    for (const x of [left, right]) {
      if (Math.abs(Math.abs(x) - frontWidth / 2) > 1e-6) continue;
      for (const item of items) {
        const isOpening = item.key === "outpost.kit.wall-window" || item.key === "outpost.kit.wall-hearth";
        const halfLength = item.key === "outpost.kit.wall-hearth" ? 1.5 : 1;
        if (isOpening && Math.abs(item.translation[0]! - x) < 1e-6
            && item.translation[2]! + halfLength > facadeZ - 1 + 1e-6) {
          throw new Error("a corner recess intersects a side window or hearth: move the front door or use a solid side bay");
        }
      }
    }
    const partitionItem = items.find((item) => item.key === "outpost.kit.partition-door");
    if (partitionItem && partitionItem.translation[0]! >= left - 1e-6 && partitionItem.translation[0]! <= right + 1e-6) {
      throw new Error("the interior partition intersects the recessed entrance: move the partition or front door");
    }
    for (const item of items) {
      if (item === door || item.key === "outpost.kit.door") {
        item.translation[2] = r6(item.translation[2]! - 1);
        item.entry = "recess";
      }
    }
    // At an end bay the existing side wall closes the recess; duplicating it
    // would leave coincident geometry and z-fighting.
    for (const [x, yaw] of [[left, 90], [right, -90]] as const) {
      if (Math.abs(Math.abs(x) - frontWidth / 2) < 1e-6) continue;
      // Published wall plaster is 0.04 m behind its anchor. Bring both
      // return joints to the inner faces of the door and facade modules;
      // their open bay remains the full two metres between these faces.
      const shift = x === left ? 0.04 : -0.04;
      items.push({ key: "outpost.kit.wall-half", translation: [r6(x + shift), 0, r6(facadeZ - 0.54)], yawDegrees: yaw, entry: "recess" });
      // A kit corner post closes the exposed, uncapped end faces where the
      // inset jamb and its return meet. It sits outside the door aperture.
      items.push({ key: "outpost.kit.corner", translation: [x, 0, r6(facadeZ - 1.04)],
        yawDegrees: x === left ? 0 : -90, entry: "recess" });
    }
    // Keep disjoint front footings in their original order and split only a
    // two-metre footing partially covered by the removed doorway bay.
    for (let i = foundations.length - 1; i >= 0; i--) {
      const footing = foundations[i]!;
      if (Math.abs(footing.translation[2]! - facadeZ) > 1e-6 || Math.abs(footing.yawDegrees) > 1e-6
          || !["foundation", "foundation-half"].includes(footing.module)) continue;
      const half = footing.module === "foundation" ? 1 : 0.5;
      const start = footing.translation[0]! - half, end = footing.translation[0]! + half;
      if (end <= left + 1e-6 || start >= right - 1e-6) continue;
      const remainder: PlanFooting[] = [];
      for (const [a, b] of [[start, Math.min(end, left)], [Math.max(start, right), end]]) {
        if (b! - a! > 1e-6) {
          if (Math.abs(b! - a! - 1) > 1e-6) throw new Error("recess does not align with the footing grid");
          remainder.push({ module: "foundation-half", translation: [r6((a! + b!) / 2), 0, facadeZ], yawDegrees: 0, entry: "recess" });
        }
      }
      foundations.splice(i, 1, ...remainder);
    }
    foundations.push({ module: "foundation", translation: [centre, 0, facadeZ - 1], yawDegrees: 0, entry: "recess" });
    for (const [x, yaw] of [[left, 90], [right, -90]] as const) {
      if (Math.abs(Math.abs(x) - frontWidth / 2) < 1e-6) continue;
      const shift = x === left ? 0.04 : -0.04;
      foundations.push({ module: "foundation-half", translation: [r6(x + shift), 0, r6(facadeZ - 0.54)], yawDegrees: yaw, entry: "recess" });
    }
    steps[0]!.translation = [...door.translation];
    entry = { depth: 1, left, right, facadeZ, threshold: [...door.translation], outerThreshold: [centre, 0, facadeZ] };
  }
  const footprint: OutpostHousePlan["footprint"] = roofline === "eaves-front"
    ? { width: length, depth: span } : { width: span, depth: length };
  let porch: OutpostHousePlan["porch"];
  if (p.attachment === "side-porch") {
    // One whole published roof section spans 6.73 m: turn it perpendicular to
    // the side wall, lower its eaves, and carry the free end on two shortened corner posts.
    // It sits at the rear so the front door and its approach remain unobstructed.
    const side = chimney === "right" ? "left" : "right";
    const sign = side === "right" ? 1 : -1;
    const wall = footprint.width / 2, rear = -footprint.depth / 2, front = footprint.depth / 2;
    const projection = 2, span = 6.73 * 0.5, end = wall + projection;
    const centreZ = rear + span / 2;
    const z0 = centreZ - span / 2, z1 = centreZ + span / 2;
    const supports = [[sign * (end - 0.14), 0, z0 + 0.14],
      [sign * (end - 0.14), 0, z1 - 0.14]];
    items.push({ key: "outpost.kit.roof", translation: [sign * (wall + 1), 2.2, centreZ], yawDegrees: 0, scale: [1, 0.25, 0.5], attachment: "side-porch" });
    for (const [index, translation] of supports.entries()) {
      items.push({ key: "outpost.kit.corner", translation, yawDegrees: index ? 90 : 0, scale: [1, 3.1 / 3.6, 1], attachment: "side-porch" });
      // The corner footing is a tiny inside fillet, not a post pad. Scale the
      // broad chimney footing and centre it under the corner module's base.
      const offset = yawPoint([-0.17, 0, -0.3988], index ? 90 : 0);
      foundations.push({ module: "foundation-chimney", translation: [r6(translation[0]! + offset[0]!), 0, r6(translation[2]! + offset[2]!)],
        yawDegrees: index ? 90 : 0, scale: [0.36, 1, 0.52], attachment: "side-porch" });
    }
    // Trace the union of the house rectangle and the porch rectangle; retain
    // the concave corners rather than reporting its bounding rectangle.
    const sideOutline = [[-wall, rear], [end, z0], [end, z1], [wall, z1], [wall, front], [-wall, front]];
    footprint.outline = sign > 0 ? sideOutline : sideOutline.map(([x, z]) => [-x!, z!]).reverse();
    porch = { side, bounds: [sign > 0 ? wall : -end, z0, sign > 0 ? end : -wall, z1], eaveHeight: 3.1, ridgeHeight: 3.58, supports };
  }
  if (entry) {
    const w = footprint.width / 2, d = footprint.depth / 2;
    // Trace only enclosed wall area; the open porch is deliberately excluded.
    // Corner bays omit the exposed corner rather than tracing a zero-area spur.
    footprint.enclosedOutline = [
      [-w, -d], [w, -d],
      ...(entry.right < w ? [[w, d], [entry.right, d]] : [[w, d - 1]]),
      ...(entry.right < w ? [[entry.right, d - 1]] : []),
      [entry.left, d - 1],
      ...(entry.left > -w ? [[entry.left, d], [-w, d]] : []),
    ];
    const outline = footprint.enclosedOutline;
    if (!porch) {
      footprint.outline = outline.map((point) => [...point]);
    } else {
      const out: number[][] = [];
      for (let i = 0; i < outline.length; i++) {
        const a = outline[i]!, b = outline[(i + 1) % outline.length]!;
        out.push(a);
        if (porch.side === "right" && a[0] === w && b[0] === w && a[1] === -d) {
          out.push([porch.bounds[2], -d], [porch.bounds[2], porch.bounds[3]], [w, porch.bounds[3]]);
        } else if (porch.side === "left" && a[0] === -w && b[0] === -w && b[1] === -d) {
          out.push([-w, porch.bounds[3]], [porch.bounds[0], porch.bounds[3]], [porch.bounds[0], -d]);
        }
      }
      // Remove only redundant points, preserving all re-entrant corners.
      footprint.outline = out.filter((point, index) => {
        const a = out[(index + out.length - 1) % out.length]!, b = out[(index + 1) % out.length]!;
        return Math.abs((point[0]! - a[0]!) * (b[1]! - point[1]!) - (point[1]! - a[1]!) * (b[0]! - point[0]!)) > 1e-9;
      });
    }
  }
  let workroom: OutpostHousePlan["workroom"];
  if (p.attachment === "side-workroom") {
    workroom = addSideWorkroom(footprint, chimney, items, foundations, entry, p.flooring === "planks");
    const sign = workroom.side === "right" ? 1 : -1;
    const wall = sign * footprint.width / 2, depth = footprint.depth / 2;
    const [left, rear, right, front] = workroom.bounds;
    const end = sign > 0 ? right : left;
    const outline = footprint.enclosedOutline ?? [[-footprint.width / 2, -depth], [footprint.width / 2, -depth],
      [footprint.width / 2, depth], [-footprint.width / 2, depth]];
    footprint.enclosedOutline = extendSide(outline, wall, rear, front,
      [[wall, rear], [end, rear], [end, front], [wall, front]]);
    footprint.outline = footprint.enclosedOutline;
  }
  let floor: OutpostHousePlan["floor"];
  if (p.flooring === "planks") {
    const inset = 0.32, x0 = -footprint.width / 2 + inset, x1 = footprint.width / 2 - inset;
    const z0 = -footprint.depth / 2 + inset, z1 = footprint.depth / 2 - inset;
    const rectangles: number[][] = [];
    let outline = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
    if (entry) {
      // Return anchors sit 0.04 m towards the bay, to join the actual
      // plaster faces; their room-facing inner edge is therefore 0.28 m out.
      const left = Math.max(x0, entry.left - 0.28), right = Math.min(x1, entry.right + 0.28);
      const bottom = entry.facadeZ - entry.depth - inset;
      rectangles.push([x0, z0, x1, bottom]);
      if (left > x0) rectangles.push([x0, bottom, left, z1]);
      if (right < x1) rectangles.push([right, bottom, x1, z1]);
      // The walls do not occupy the entire mitered inset beside each jamb.
      // Fill the room-side pockets up to the actual return's inside face.
      const pocketTop = entry.facadeZ - entry.depth - 0.04;
      const innerLeft = Math.max(x0, entry.left), innerRight = Math.min(x1, entry.right);
      if (innerLeft > left) rectangles.push([left, bottom, innerLeft, pocketTop]);
      if (right > innerRight) rectangles.push([innerRight, bottom, right, pocketTop]);
      outline = [[x0, z0], [x1, z0],
        ...(right < x1 ? [[x1, z1], [right, z1], [right, pocketTop]]
          : right > innerRight ? [[x1, pocketTop]] : []),
        ...(right > innerRight ? [[innerRight, pocketTop]] : []),
        [innerRight, bottom], [innerLeft, bottom],
        ...(innerLeft > left ? [[innerLeft, pocketTop], [left, pocketTop]] : []),
        ...(left > x0 ? [[left, z1], [x0, z1]] : [])];
    } else rectangles.push([x0, z0, x1, z1]);
    if (workroom) {
      const sign = workroom.side === "right" ? 1 : -1;
      const wall = workroom.passage[0]!, insideWall = r6(wall - sign * inset);
      const roomWall = r6(wall + sign * WORKROOM_FLOOR_INSET);
      const [left, rear, right, front] = workroom.bounds;
      const roomRear = r6(rear + inset), roomFront = r6(front - inset);
      const roomEnd = r6((sign > 0 ? right : left) - sign * inset);
      const doorRear = r6(workroom.passage[2]! + DOOR.x0), doorFront = r6(workroom.passage[2]! + DOOR.x1);
      rectangles.push([Math.min(roomWall, roomEnd), roomRear, Math.max(roomWall, roomEnd), roomFront],
        [Math.min(roomWall, insideWall), doorRear, Math.max(roomWall, insideWall), doorFront]);
      outline = extendSide(outline, insideWall, doorRear, doorFront,
        [[insideWall, doorRear], [roomWall, doorRear], [roomWall, roomRear], [roomEnd, roomRear],
         [roomEnd, roomFront], [roomWall, roomFront], [roomWall, doorFront], [insideWall, doorFront]]);
    }
    const tiles: NonNullable<OutpostHousePlan["floor"]>["tiles"] = [];
    for (const [left, bottom, right, top] of rectangles) {
      for (let x = left!; x < right! - 1e-8; x += 1) {
        const endX = Math.min(x + 1, right!);
        for (let z = bottom!; z < top! - 1e-8; z += 1) {
          const endZ = Math.min(z + 1, top!);
          tiles.push({ translation: [r6((x + endX) / 2), 0, r6((z + endZ) / 2)], scale: [r6(endX - x), 1, r6(endZ - z)] });
        }
      }
    }
    floor = { material: "planks", top: 0.02, wallInset: inset, returnInset: 0.28,
      ...(workroom ? { workroomInset: WORKROOM_FLOOR_INSET } : {}), grain: "+X", outline, tiles };
  }
  return {
    schema: OUTPOST_HOUSE_PLAN_SCHEMA, family: OUTPOST_HOUSE_FAMILY, version: manifest.version, roofline,
    ...(floor ? { floor } : {}), footprint, ...(porch ? { porch } : {}), ...(workroom ? { workroom } : {}),
    frame, elevations, chimney, doorway, partition, ...(entry ? { entry } : {}), items, foundations, steps,
    parts: [...new Set(items.map((item) => item.key.slice("outpost.kit.".length)))].sort(),
  };
}

// ---------------------------------------------------------------------------------------------------- collision proxies

export type CollisionProxy = { name: string; tag: string; center: number[]; size: number[] };
/**
 * Every module's box proxies (its `collisionProxies`, in the module's frame) moved into the house's frame by its item's
 * yaw (a quarter turn swaps the box's X and Z) and translation. Presentation metadata, as the kit's: the game keeps its
 * own colliders.
 */
export function houseCollisionProxies(plan: OutpostHousePlan, proxies: Record<string, readonly CollisionProxy[]>) {
  return plan.items.flatMap((item, index) => {
    const part = item.key.slice("outpost.kit.".length);
    const own = proxies[part];
    if (!own) throw new Error(`no collision proxies for ${part}`);
    const quarter = Math.round(item.yawDegrees / 90);
    if (Math.abs(quarter * 90 - item.yawDegrees) > 1e-6) throw new Error(`${item.key} is turned ${item.yawDegrees}°, off the quarter turns a box proxy keeps`);
    return own.map((proxy) => {
      const scale = item.scale ?? [1, 1, 1];
      const c = yawPoint(proxy.center.map((v, i) => v * scale[i]!), item.yawDegrees);
      const size = proxy.size.map((v, i) => v * scale[i]!);
      const swap = quarter % 2 !== 0;
      return {
        item: index, key: item.key, name: proxy.name, tag: proxy.tag,
        center: [r6(c[0]! + item.translation[0]!), r6(c[1]! + item.translation[1]!), r6(c[2]! + item.translation[2]!)],
        size: swap ? [size[2]!, size[1]!, size[0]!] : size,
      };
    });
  });
}

// ---------------------------------------------------------------------------------------------------- operations

const json = (id: string, kind: string, extra: object = {}) => ({ id, assetKinds: [kind], mediaTypes: ["application/json"], ...extra });
const glb = (id: string, kind: string, extra: object = {}) => ({ id, assetKinds: [kind], mediaTypes: ["model/gltf-binary"], ...extra });
const many = { cardinality: { min: 1, max: 64 } };
const colour = { type: "string", pattern: "^#[0-9a-f]{6}$" };
const operation = (component: string, label: string, description: string, inputs: object[], output: object, parameterSchema: object): AssetOperationDescriptor =>
  createAssetOperationDescriptor({
    schemaVersion: 1, id: `recipe.outpost-house.${component}`, version: "1", category: "recipe.outpost-house", label, description,
    inputs, outputs: [output], parameterSchema: { type: "object", additionalProperties: false, ...parameterSchema },
  });

/**
 * The family's operations: typed ports (a plan, module meshes, a material library, far geometry, baked pages, LOD
 * chains), so workflow-editor connects only what fits, and JSON-Schema parameters, so it offers their controls. The
 * component build runs them through runAssetOperation (scripts/outpost-house-components.ts); a workflow runs the same
 * registrations through createAssetOperationWorkflowExecutor.
 */
export const OUTPOST_HOUSE_OPERATIONS = {
  plan: operation("plan", "Outpost house: structural plan", "Footprint, roofline, elevations and chimney: which kit module goes where.", [],
    json("output", "outpost-house-plan"), {
      required: ["params", "seeds"],
      properties: { params: { type: "object" }, seeds: { type: "object", additionalProperties: false, properties: { layout: { type: "integer", minimum: 0, maximum: SEED_MAX } } } },
    }),
  module: operation("module", "Outpost house: module geometry", "One authored kit module, laid as the kit lays it, with untextured placeholder materials.", [],
    glb("output", "outpost-module"), { required: ["part"], properties: { part: { type: "string" } } }),
  moduleLod: operation("module-lod", "Outpost house: module level", "lod.py's edge collapse of a module, with MikkTSpace tangents.",
    [glb("source", "outpost-module")], glb("output", "outpost-module"), { required: ["ratio"], properties: { ratio: { type: "number", exclusiveMinimum: 0, exclusiveMaximum: 1 } } }),
  materials: operation("materials", "Outpost house: materials", "The kit's textured materials at a roofing, wear and palette.", [],
    glb("output", "outpost-material-library"), {
      required: ["roof", "wear", "palette"],
      properties: {
        roof: { enum: ["shingle", "slate"] }, wear: { type: "number", minimum: 0, maximum: 1 },
        palette: { type: "object", additionalProperties: false, required: ["plaster", "timber", "planks"], properties: { plaster: colour, timber: colour, planks: colour } },
      },
    }),
  proxies: operation("proxies", "Outpost house: collision proxies", "Every module's box proxies in the house's frame.",
    [json("plan", "outpost-house-plan"), glb("modules", "outpost-module", many)], json("output", "collision-proxies"), {}),
  farGeometry: operation("far-geometry", "Outpost house: far geometry", "The plan's lod2 and lod3 cards and its block impostor, untextured, their pages laid out.",
    [json("plan", "outpost-house-plan")], glb("output", "outpost-far-geometry"), {}),
  farBake: operation("far-bake", "Outpost house: far pages", "The far and impostor pages baked from the modules dressed with a material library.",
    [json("plan", "outpost-house-plan"), glb("far", "outpost-far-geometry"), glb("materials", "outpost-material-library")], glb("output", "outpost-material-library"), {}),
  chain: operation("chain", "Outpost house: LOD chain", "The house's kit-lod-chain-v1 chain, its silhouettes measured on the untextured levels.",
    [json("plan", "outpost-house-plan"), glb("modules", "outpost-module", many), glb("lod1", "outpost-module", many), glb("far", "outpost-far-geometry")],
    json("output", "lod-chain"), {}),
  assembly: operation("assembly", "Outpost house: assembly", "One level of the house: its modules placed by the plan and given their materials.",
    [json("plan", "outpost-house-plan"), glb("modules", "outpost-module", { ...many, required: false }), glb("far", "outpost-far-geometry", { required: false }),
      glb("materials", "outpost-material-library"), glb("pages", "outpost-material-library", { required: false })],
    glb("output", "scene"), { required: ["level"], properties: { level: { enum: ["lod0", "lod1", "lod2", "lod3", "impostor"] } } }),
  descriptor: operation("descriptor", "Outpost house: descriptor", "The house's descriptor entry: its composition, levels, chain, proxies and budgets.",
    [json("plan", "outpost-house-plan"), json("chain", "lod-chain"), json("proxies", "collision-proxies"), glb("levels", "scene", { cardinality: { min: 5, max: 5 } })],
    json("output", "outpost-house-descriptor"), { required: ["key", "materials"], properties: { key: { type: "string" }, materials: { type: "object" } } }),
} as const satisfies Record<string, AssetOperationDescriptor>;
