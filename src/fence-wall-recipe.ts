// The fence and wall family (#143, docs/fence-wall-kit.md): modular pieces on a square grid whose ports share one
// cross-section, so any two connected pieces meet in the same edge loop at any quarter turn. This module is the
// family's data and its pure steps, with no Blender and no glTF:
//
// - the typed parameter manifest (assets/recipes/fence-wall.json, schema fence-wall-recipe-v1) and its validation,
//   in the Outpost house family's format (src/outpost-house-recipe.ts, #1004) until #1042 settles the shared one;
// - the connection description: the grid, frame, quarter turns, each piece's ports, the style's port profile (the
//   points every piece has on a port plane), the tolerances and the overlap rule;
// - the reference layout evaluator for previews and tests (placement, collision and traversal stay with games);
// - the arguments each piece's Blender run takes, its collision proxies, and the asset-operation descriptors of every
//   component, which workflow-editor offers as nodes.
//
// The Blender components, the assemblies and the descriptor are scripts/fence-wall-components.ts.
import { canonicalJson } from "./canonical.js";
import { componentSeed } from "./component-builds.js";
import { sha256Text } from "./hash.js";
import { createAssetOperationDescriptor, type AssetOperationDescriptor } from "./operations.js";

export const FENCE_WALL_FAMILY = "fence-wall";
export const FENCE_WALL_RECIPE_SCHEMA = "fence-wall-recipe-v1";
export const FENCE_WALL_CONNECTION_SCHEMA = "fence-wall-connection-v1";
/** The manifest, repository-relative. */
export const FENCE_WALL_MANIFEST = "assets/recipes/fence-wall.json";

export const FENCE_WALL_STYLES = ["rail-fence", "stone-wall"] as const;
export type FenceWallStyle = (typeof FENCE_WALL_STYLES)[number];
export const FENCE_WALL_PIECES = ["end", "straight", "corner", "tee", "cross"] as const;
export type FenceWallPiece = (typeof FENCE_WALL_PIECES)[number];
/** Counter-clockwise seen from +Y: one quarter turn maps each direction to the next. */
export const FENCE_WALL_DIRECTIONS = ["east", "north", "west", "south"] as const;
export type FenceWallDirection = (typeof FENCE_WALL_DIRECTIONS)[number];
/** The components that read the manifest's parameters: every piece, one kind of piece, or the material set. */
export const FENCE_WALL_OWNERS = ["shared", "ends", "straights", "junctions", "materials"] as const;
export type FenceWallOwner = (typeof FENCE_WALL_OWNERS)[number];
/** Which owner's parameters each piece reads beside the shared ones. */
export const PIECE_OWNER: Readonly<Record<FenceWallPiece, FenceWallOwner>> = { end: "ends", straight: "straights", corner: "junctions", tee: "junctions", cross: "junctions" };

/** Ports at quarter turn 0. Every piece is symmetric about its arms, so a mirror image is one of its turns: mirroring is never needed. */
export const FENCE_WALL_PORTS: Readonly<Record<FenceWallPiece, readonly FenceWallDirection[]>> = {
  end: ["east"], straight: ["east", "west"], corner: ["east", "north"], tee: ["east", "north", "west"], cross: ["east", "north", "west", "south"],
};
/** glTF right-handed +Y up: east +X, north -Z, west -X, south +Z. Grid cells use the same (x, z) axes. */
export const FENCE_WALL_VECTORS: Readonly<Record<FenceWallDirection, readonly [number, number]>> = { east: [1, 0], north: [0, -1], west: [-1, 0], south: [0, 1] };
/** A piece's position tolerance: port points, anchors and edge loops agree within this many metres. */
export const FENCE_WALL_TOLERANCE = { position: 0.001, uv: 0.0005, normal: 0.001 } as const;
/** How far a post or pier cap reaches past its post (m, each side). */
export const CAP_OVERHANG = 0.05;

// ---------------------------------------------------------------------------------------------------- the manifest

interface ParamBase {
  /** A dotted key into a variant's parameters: `cell`, `rail.height`, `palette.wood`. */
  key: string; label: string; help: string;
  /** The component that reads it; an edit reruns that component and what depends on it, nothing else. */
  component: FenceWallOwner;
  /** The styles that read it; all when left out. */
  styles?: FenceWallStyle[];
}
/** A parameter's descriptor: the house family's ParamSpec with the styles that read it. */
export type FenceWallParamSpec =
  | (ParamBase & { kind: "number"; min: number; max: number; step: number; default: number; unit?: string })
  | (ParamBase & { kind: "choice"; options: string[]; default: string })
  | (ParamBase & { kind: "colour"; default: string });

export interface FenceWallSeedGroup { id: string; label: string; help: string; components: FenceWallOwner[]; styles?: FenceWallStyle[]; default: number }
export interface FenceWallVariant { label: string; description: string; params: Record<string, unknown>; seeds?: Record<string, number> }
export interface FenceWallPlacement { id: string; piece: FenceWallPiece; cell: [number, number]; turns: number }
export interface FenceWallPreview { label: string; description: string; placements: FenceWallPlacement[] }
export interface FenceWallManifest {
  schema: typeof FENCE_WALL_RECIPE_SCHEMA;
  family: typeof FENCE_WALL_FAMILY;
  label: string;
  description: string;
  /** Generation semantics: part of every sub-seed, bumped when the same parameters would build something else. */
  version: number;
  materials: { recipe: string; note: string };
  seedGroups: FenceWallSeedGroup[];
  parameters: FenceWallParamSpec[];
  variants: Record<string, FenceWallVariant>;
  /** Preview layouts every variant assembles: deterministic compositions, not placement authority. */
  previews: Record<string, FenceWallPreview>;
}

const TOKEN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ID = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const HEX = /^#[0-9a-f]{6}$/;
const SEED_MAX = 2 ** 31 - 1;
export const SEED_GROUPS = ["stones"] as const;
export type FenceWallSeedGroupId = (typeof SEED_GROUPS)[number];
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const same = (a: unknown, b: unknown) => canonicalJson(a as never) === canonicalJson(b as never);

export class FenceWallManifestError extends Error {
  constructor(at: string, message: string) { super(`${at}: ${message}`); this.name = "FenceWallManifestError"; }
}

function exactKeys(value: Record<string, unknown>, required: string[], optional: string[], at: string) {
  for (const key of required) if (!Object.hasOwn(value, key)) throw new FenceWallManifestError(at, `missing '${key}'`);
  for (const key of Object.keys(value)) if (!required.includes(key) && !optional.includes(key)) throw new FenceWallManifestError(`${at}.${key}`, "is not a known field");
}

function text(value: unknown, at: string) {
  if (typeof value !== "string" || !value.trim()) throw new FenceWallManifestError(at, "must be a non-empty string");
  return value;
}

function checkValue(spec: FenceWallParamSpec, value: unknown, at: string): void {
  switch (spec.kind) {
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) throw new FenceWallManifestError(at, "must be a number");
      if (value < spec.min) throw new FenceWallManifestError(at, `${value} is below the minimum ${spec.min}`);
      if (value > spec.max) throw new FenceWallManifestError(at, `${value} is above the maximum ${spec.max}`);
      const steps = (value - spec.min) / spec.step;
      if (Math.abs(steps - Math.round(steps)) > 1e-9) throw new FenceWallManifestError(at, `${value} is not on the ${spec.step} step from ${spec.min}`);
      return;
    }
    case "choice":
      if (typeof value !== "string" || !spec.options.includes(value)) throw new FenceWallManifestError(at, `must be one of ${spec.options.join(", ")}`);
      return;
    case "colour":
      if (typeof value !== "string" || !HEX.test(value)) throw new FenceWallManifestError(at, "must be a #rrggbb sRGB colour (lowercase)");
  }
}

function checkStyles(value: unknown, at: string) {
  if (value === undefined) return;
  if (!Array.isArray(value) || !value.length || !value.every((s) => (FENCE_WALL_STYLES as readonly unknown[]).includes(s))) {
    throw new FenceWallManifestError(at, `must list styles of ${FENCE_WALL_STYLES.join(", ")}`);
  }
}

function checkSpec(value: unknown, at: string): FenceWallParamSpec {
  if (!isObject(value)) throw new FenceWallManifestError(at, "must be an object");
  const base = ["key", "label", "help", "component", "kind", "default"];
  const kind = value.kind;
  if (kind === "number") exactKeys(value, [...base, "min", "max", "step"], ["unit", "styles"], at);
  else if (kind === "choice") exactKeys(value, [...base, "options"], ["styles"], at);
  else if (kind === "colour") exactKeys(value, base, ["styles"], at);
  else throw new FenceWallManifestError(`${at}.kind`, "must be number, choice or colour");
  if (typeof value.key !== "string" || !/^[a-z]+(?:\.[a-z]+)?$/.test(value.key)) throw new FenceWallManifestError(`${at}.key`, "must be a lowercase key, at most one dot");
  text(value.label, `${at}.label`);
  text(value.help, `${at}.help`);
  if (!(FENCE_WALL_OWNERS as readonly unknown[]).includes(value.component)) throw new FenceWallManifestError(`${at}.component`, `must be one of ${FENCE_WALL_OWNERS.join(", ")}`);
  checkStyles(value.styles, `${at}.styles`);
  if (kind === "number") {
    for (const field of ["min", "max", "step"]) if (typeof value[field] !== "number" || !Number.isFinite(value[field])) throw new FenceWallManifestError(`${at}.${field}`, "must be a number");
    if (!((value.step as number) > 0) || (value.min as number) > (value.max as number)) throw new FenceWallManifestError(at, "needs min <= max and a positive step");
  }
  if (kind === "choice" && (!Array.isArray(value.options) || !value.options.length || !value.options.every((o) => typeof o === "string" && TOKEN.test(o)))) {
    throw new FenceWallManifestError(`${at}.options`, "must list lowercase tokens");
  }
  const spec = value as unknown as FenceWallParamSpec;
  checkValue(spec, value.default, `${at}.default`);
  return spec;
}

function checkSeed(value: unknown, at: string) {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > SEED_MAX) throw new FenceWallManifestError(at, `must be an integer seed 0..${SEED_MAX}`);
}

/** The keys the pieces and the materials read: the recipe's contract with the manifest. */
const REQUIRED_KEYS = [
  "style", "cell", "height", "sink", "cap", "rails", "rail.height", "rail.depth", "post.width", "wall.base", "wall.top", "coping.height", "coping.width",
  "coping.stones", "end.width", "straight.post", "junction.width", "palette.wood", "palette.stone", "weathering",
] as const;

/**
 * The manifest, validated: unknown fields, parameters, seed groups and values, out-of-range and off-step numbers,
 * unknown choices, and parameters a variant's style does not read all fail with the offending JSON path, before any
 * component runs. Every variant is also checked as a whole (posts that fit their cell, rails that fit their post, a
 * coping that covers its wall), and every preview is evaluated: a layout with a mismatched or open port fails.
 */
export function validateFenceWallManifest(value: unknown): FenceWallManifest {
  if (!isObject(value)) throw new FenceWallManifestError("$", "must be an object");
  exactKeys(value, ["schema", "family", "label", "description", "version", "materials", "seedGroups", "parameters", "variants", "previews"], [], "$");
  if (value.schema !== FENCE_WALL_RECIPE_SCHEMA) throw new FenceWallManifestError("$.schema", `must be ${FENCE_WALL_RECIPE_SCHEMA}`);
  if (value.family !== FENCE_WALL_FAMILY) throw new FenceWallManifestError("$.family", `must be ${FENCE_WALL_FAMILY}`);
  text(value.label, "$.label");
  text(value.description, "$.description");
  if (!Number.isInteger(value.version) || (value.version as number) < 1) throw new FenceWallManifestError("$.version", "must be a positive integer");
  if (!isObject(value.materials)) throw new FenceWallManifestError("$.materials", "must be an object");
  exactKeys(value.materials, ["recipe", "note"], [], "$.materials");
  text(value.materials.recipe, "$.materials.recipe");
  text(value.materials.note, "$.materials.note");
  if (!Array.isArray(value.parameters) || !value.parameters.length) throw new FenceWallManifestError("$.parameters", "must list parameters");
  const specs = value.parameters.map((spec, index) => checkSpec(spec, `$.parameters[${index}]`));
  const keys = specs.map((spec) => spec.key);
  const duplicate = keys.find((key, index) => keys.indexOf(key) !== index);
  if (duplicate) throw new FenceWallManifestError("$.parameters", `declares '${duplicate}' twice`);
  for (const required of REQUIRED_KEYS) if (!keys.includes(required)) throw new FenceWallManifestError("$.parameters", `must declare '${required}'`);
  const style = specs.find((spec) => spec.key === "style")!;
  if (style.kind !== "choice" || !same([...style.options].sort(), [...FENCE_WALL_STYLES].sort()) || style.component !== "shared" || style.styles) {
    throw new FenceWallManifestError("$.parameters", `'style' must be a shared choice of exactly ${FENCE_WALL_STYLES.join(", ")} for every style`);
  }
  if (!Array.isArray(value.seedGroups)) throw new FenceWallManifestError("$.seedGroups", "must be a list");
  const groups = value.seedGroups.map((group, index) => {
    const at = `$.seedGroups[${index}]`;
    if (!isObject(group)) throw new FenceWallManifestError(at, "must be an object");
    exactKeys(group, ["id", "label", "help", "components", "default"], ["styles"], at);
    if (typeof group.id !== "string" || !TOKEN.test(group.id)) throw new FenceWallManifestError(`${at}.id`, "must be a lowercase token");
    text(group.label, `${at}.label`);
    text(group.help, `${at}.help`);
    if (!Array.isArray(group.components) || !group.components.length || !group.components.every((c) => (FENCE_WALL_OWNERS as readonly unknown[]).includes(c))) {
      throw new FenceWallManifestError(`${at}.components`, `must list components of ${FENCE_WALL_OWNERS.join(", ")}`);
    }
    checkStyles(group.styles, `${at}.styles`);
    checkSeed(group.default, `${at}.default`);
    return group as unknown as FenceWallSeedGroup;
  });
  if (!same(groups.map((g) => g.id).sort(), [...SEED_GROUPS].sort())) throw new FenceWallManifestError("$.seedGroups", `must declare exactly ${SEED_GROUPS.join(", ")}`);
  if (!isObject(value.previews) || !Object.keys(value.previews).length) throw new FenceWallManifestError("$.previews", "must name preview layouts");
  for (const [id, preview] of Object.entries(value.previews)) {
    const at = `$.previews.${id}`;
    if (!TOKEN.test(id)) throw new FenceWallManifestError(at, "preview ids are lowercase tokens");
    if (!isObject(preview)) throw new FenceWallManifestError(at, "must be an object");
    exactKeys(preview, ["label", "description", "placements"], [], at);
    text(preview.label, `${at}.label`);
    text(preview.description, `${at}.description`);
    if (!Array.isArray(preview.placements) || !preview.placements.length) throw new FenceWallManifestError(`${at}.placements`, "must list placements");
    preview.placements.forEach((placement, index) => {
      if (!isObject(placement)) throw new FenceWallManifestError(`${at}.placements[${index}]`, "must be an object");
      exactKeys(placement, ["id", "piece", "cell", "turns"], [], `${at}.placements[${index}]`);
    });
    let report: FenceWallLayoutReport;
    try {
      report = evaluateFenceWallLayout((preview.placements as FenceWallPlacement[]).map((p) => ({ ...p, profile: "preview" })));
    } catch (error) {
      throw new FenceWallManifestError(`${at}.placements`, error instanceof Error ? error.message : String(error));
    }
    if (report.mismatches.length || report.openEnds.length) {
      throw new FenceWallManifestError(`${at}.placements`, `do not connect: ${canonicalJson({ mismatches: report.mismatches, openEnds: report.openEnds } as never)}`);
    }
  }
  if (!isObject(value.variants) || !Object.keys(value.variants).length) throw new FenceWallManifestError("$.variants", "must name variants");
  const manifest = value as unknown as FenceWallManifest;
  for (const [id, variant] of Object.entries(value.variants)) {
    const at = `$.variants.${id}`;
    if (!TOKEN.test(id)) throw new FenceWallManifestError(at, "variant ids are lowercase tokens");
    if (!isObject(variant)) throw new FenceWallManifestError(at, "must be an object");
    exactKeys(variant, ["label", "description", "params"], ["seeds"], at);
    text(variant.label, `${at}.label`);
    text(variant.description, `${at}.description`);
    if (!isObject(variant.params)) throw new FenceWallManifestError(`${at}.params`, "must be an object");
    if (variant.seeds !== undefined && !isObject(variant.seeds)) throw new FenceWallManifestError(`${at}.seeds`, "must be an object");
    resolveFenceWall(manifest, { variant: id });
  }
  return manifest;
}

/** What a parameter listing gives a tool: every parameter's descriptor, the seed groups, the variants and the previews. */
export function fenceWallParameters(manifest: FenceWallManifest) {
  return {
    schema: "fence-wall-parameters-v1", family: manifest.family, version: manifest.version,
    parameters: manifest.parameters, seedGroups: manifest.seedGroups,
    variants: Object.fromEntries(Object.entries(manifest.variants).map(([id, variant]) => [id, { label: variant.label, description: variant.description }])),
    previews: Object.fromEntries(Object.entries(manifest.previews).map(([id, preview]) => [id, { label: preview.label, description: preview.description, pieces: preview.placements.length }])),
    pieces: FENCE_WALL_PIECES.map((piece) => ({ piece, ports: FENCE_WALL_PORTS[piece], owner: PIECE_OWNER[piece] })),
  };
}

// ---------------------------------------------------------------------------------------------------- requests

/** A style to build: a manifest variant (or the defaults), with parameter edits and seed overrides on top. */
export interface FenceWallRequest {
  variant?: string;
  /** Values by parameter key, over the variant's. */
  set?: Record<string, unknown>;
  seeds?: Partial<Record<FenceWallSeedGroupId, number>>;
}
export interface ResolvedFenceWall {
  style: FenceWallStyle;
  /** Every parameter the style reads, by key, sorted. */
  params: Record<string, unknown>;
  /** Every seed group the style reads. */
  seeds: Partial<Record<FenceWallSeedGroupId, number>>;
}

const readsStyle = (styles: FenceWallStyle[] | undefined, style: FenceWallStyle) => !styles || styles.includes(style);

/**
 * Fill a request from its variant and the defaults; every value is checked against its descriptor, a parameter the
 * style does not read is refused, and the whole set is checked against the geometry's constraints.
 */
export function resolveFenceWall(manifest: FenceWallManifest, request: FenceWallRequest = {}): ResolvedFenceWall {
  const variant = request.variant === undefined ? undefined : manifest.variants[request.variant];
  if (request.variant !== undefined && !variant) throw new Error(`no fence-wall variant '${request.variant}'`);
  const at = request.variant === undefined ? "$.request" : `$.variants.${request.variant}`;
  const specs = new Map(manifest.parameters.map((spec) => [spec.key, spec]));
  const sources = [[`${at}.params`, variant?.params ?? {}], ["$.request.set", request.set ?? {}]] as const;
  for (const [source, values] of sources) {
    for (const [key, value] of Object.entries(values)) {
      const spec = specs.get(key);
      if (!spec) throw new FenceWallManifestError(`${source}.${key}`, "is not a parameter of the family");
      checkValue(spec, value, `${source}.${key}`);
    }
  }
  const pick = (key: string, fallback: unknown) => request.set && Object.hasOwn(request.set, key) ? request.set[key]
    : variant && Object.hasOwn(variant.params, key) ? variant.params[key] : fallback;
  const style = pick("style", specs.get("style")!.default) as FenceWallStyle;
  for (const [source, values] of sources) {
    for (const key of Object.keys(values)) {
      if (!readsStyle(specs.get(key)!.styles, style)) throw new FenceWallManifestError(`${source}.${key}`, `is not read by the ${style} style`);
    }
  }
  const params = Object.fromEntries(manifest.parameters.filter((spec) => readsStyle(spec.styles, style))
    .map((spec): [string, unknown] => [spec.key, structuredClone(pick(spec.key, spec.default))]).sort(([a], [b]) => (a < b ? -1 : 1)));
  const seeds: Partial<Record<FenceWallSeedGroupId, number>> = {};
  for (const group of manifest.seedGroups) {
    if (!readsStyle(group.styles, style)) continue;
    const requested = request.seeds?.[group.id as FenceWallSeedGroupId];
    const value = requested ?? variant?.seeds?.[group.id] ?? group.default;
    checkSeed(value, `${requested == null ? at : "$.request"}.seeds.${group.id}`);
    seeds[group.id as FenceWallSeedGroupId] = value;
  }
  for (const [source, values] of [["$.request.seeds", request.seeds ?? {}], [`${at}.seeds`, variant?.seeds ?? {}]] as const) {
    for (const key of Object.keys(values)) {
      const group = manifest.seedGroups.find((g) => g.id === key);
      if (!group) throw new FenceWallManifestError(`${source}.${key}`, "is not a seed group");
      if (!readsStyle(group.styles, style)) throw new FenceWallManifestError(`${source}.${key}`, `is not read by the ${style} style`);
    }
  }
  const resolved = { style, params, seeds };
  checkFenceWallGeometry(resolved, at);
  return resolved;
}

const num = (resolved: ResolvedFenceWall, key: string) => resolved.params[key] as number;

/** The constraints between values that no single descriptor states. */
function checkFenceWallGeometry(resolved: ResolvedFenceWall, at: string) {
  const fail = (message: string) => { throw new FenceWallManifestError(at, message); };
  const cell = num(resolved, "cell"), height = num(resolved, "height");
  const widest = Math.max(num(resolved, "end.width"), num(resolved, "junction.width"), 1);
  if (resolved.style === "rail-fence") {
    const post = num(resolved, "post.width");
    if (post * widest + 2 * CAP_OVERHANG > cell / 2) fail(`the widest post and its cap (${round(post * widest + 2 * CAP_OVERHANG)} m) must fit half the ${cell} m cell`);
    if (num(resolved, "rail.depth") > post) fail("a rail must not be deeper than the post that hides its end");
    if (num(resolved, "rails") * num(resolved, "rail.height") > height / 2) fail("the rails together must take at most half the post's height");
  } else {
    const base = num(resolved, "wall.base"), top = num(resolved, "wall.top"), copeHeight = num(resolved, "coping.height"), copeWidth = num(resolved, "coping.width");
    if (top > base) fail("the wall's top must not be thicker than its base");
    if (copeWidth < top) fail("the coping must be at least as wide as the wall's top, which it covers");
    if (copeHeight > height - 0.3) fail("the coping must leave at least 0.3 m of wall below it");
    if (base * widest + 2 * CAP_OVERHANG > cell / 2) fail(`the widest pier and its cap (${round(base * widest + 2 * CAP_OVERHANG)} m) must fit half the ${cell} m cell`);
    if (cell / 2 / num(resolved, "coping.stones") < 0.08) fail("cope stones must be at least 8 cm long: fewer stones or a larger cell");
  }
}

/** The parameters (and seed groups) one owner reads, by the manifest's ownership and the style. */
export function ownerParameters(manifest: FenceWallManifest, resolved: ResolvedFenceWall, owner: FenceWallOwner) {
  const params = Object.fromEntries(manifest.parameters.filter((spec) => spec.component === owner && Object.hasOwn(resolved.params, spec.key))
    .map((spec) => [spec.key, resolved.params[spec.key]]));
  const seeds = Object.fromEntries(manifest.seedGroups.filter((group) => group.components.includes(owner) && Object.hasOwn(resolved.seeds, group.id))
    .map((group) => [group.id, resolved.seeds[group.id as FenceWallSeedGroupId]]));
  return { params, seeds };
}

// ---------------------------------------------------------------------------------------------------- pieces

export const round = (value: number) => { const r = Math.round(value * 1e6) / 1e6; return r === 0 ? 0 : r; };

/** What one piece's Blender run (adapters/blender/fence_wall.py) takes: its derived geometry, no manifest keys. */
export type FenceWallPieceArguments =
  | { style: "rail-fence"; piece: FenceWallPiece; cell: number; height: number; sink: number; cap: "flat" | "pitched";
    rails: number; railHeight: number; railDepth: number; post: number | null }
  | { style: "stone-wall"; piece: FenceWallPiece; cell: number; height: number; sink: number; cap: "flat" | "pitched";
    base: number; top: number; copingHeight: number; copingWidth: number; stones: number; pier: number | null; seed: number };

/** The width of a piece's post or pier, or null for a straight without one. */
function centreWidth(resolved: ResolvedFenceWall, piece: FenceWallPiece) {
  const unit = num(resolved, resolved.style === "rail-fence" ? "post.width" : "wall.base");
  if (piece === "straight") return resolved.params["straight.post"] === "post" ? round(unit) : null;
  return round(unit * num(resolved, piece === "end" ? "end.width" : "junction.width"));
}

/** One piece's run arguments: the shared values its style reads, its own owner's, and its stones' sub-seed. */
export function fenceWallPieceArguments(manifest: Pick<FenceWallManifest, "version">, resolved: ResolvedFenceWall, piece: FenceWallPiece): FenceWallPieceArguments {
  const shared = { piece, cell: num(resolved, "cell"), height: num(resolved, "height"), sink: num(resolved, "sink"), cap: resolved.params.cap as "flat" | "pitched" };
  if (resolved.style === "rail-fence") {
    return { style: "rail-fence", ...shared, rails: num(resolved, "rails"), railHeight: num(resolved, "rail.height"), railDepth: num(resolved, "rail.depth"), post: centreWidth(resolved, piece) };
  }
  return {
    style: "stone-wall", ...shared, base: num(resolved, "wall.base"), top: num(resolved, "wall.top"), copingHeight: num(resolved, "coping.height"),
    copingWidth: num(resolved, "coping.width"), stones: num(resolved, "coping.stones"), pier: centreWidth(resolved, piece),
    seed: componentSeed({ recipe: FENCE_WALL_FAMILY, version: manifest.version, group: "stones", seed: resolved.seeds.stones ?? 0, component: `piece.${piece}` }),
  };
}

/** The material set's arguments: the style's texture, its tint and the weathering. */
export function fenceWallMaterialArguments(resolved: ResolvedFenceWall) {
  return {
    style: resolved.style, texture: resolved.style === "rail-fence" ? "wood" : "stone",
    tint: resolved.params[resolved.style === "rail-fence" ? "palette.wood" : "palette.stone"] as string, weathering: num(resolved, "weathering"),
  };
}

/** The material every piece of a style draws, named by the style; the material set binds it. */
export const fenceWallMaterialName = (style: FenceWallStyle) => `fence-wall-${style === "rail-fence" ? "wood" : "stone"}`;

// ---------------------------------------------------------------------------------------------------- connections

function turnsOf(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 3) throw new Error("fence-wall turns must be 0..3 quarter turns");
  return value;
}

/** A direction after `turns` counter-clockwise quarter turns about +Y. */
export function turnDirection(direction: FenceWallDirection, turns: number): FenceWallDirection {
  const index = FENCE_WALL_DIRECTIONS.indexOf(direction);
  if (index < 0) throw new Error(`unknown fence-wall direction '${String(direction)}'`);
  return FENCE_WALL_DIRECTIONS[(index + turnsOf(turns)) % 4]!;
}

export const oppositeDirection = (direction: FenceWallDirection) => turnDirection(direction, 2);

/** A piece's ports after `turns`, in canonical direction order. */
export function fenceWallPorts(piece: FenceWallPiece, turns: number): FenceWallDirection[] {
  if (!(FENCE_WALL_PIECES as readonly unknown[]).includes(piece)) throw new Error(`unknown fence-wall piece '${String(piece)}'`);
  const rotated = new Set(FENCE_WALL_PORTS[piece].map((d) => turnDirection(d, turns)));
  return FENCE_WALL_DIRECTIONS.filter((d) => rotated.has(d));
}

/** A port's anchor in the piece's frame: the midpoint of the cell's edge, on the ground. */
export function fenceWallAnchor(direction: FenceWallDirection, cell: number): [number, number, number] {
  const [x, z] = FENCE_WALL_VECTORS[direction];
  return [round((x * cell) / 2), 0, round((z * cell) / 2)];
}

/** A point of the piece's frame after `turns` counter-clockwise quarter turns about +Y (east +X turns to north -Z). */
export function turnPoint([x, y, z]: readonly number[], turns: number): [number, number, number] {
  let p: [number, number, number] = [x!, y!, z!];
  for (let i = 0; i < turnsOf(turns); i++) p = [p[2], p[1], -p[0]];
  return [p[0] === 0 ? 0 : p[0], p[1], p[2] === 0 ? 0 : p[2]];
}

/**
 * The style's port profile: every point a piece has on a port plane, as (across, up) in metres, `across` along
 * up × outward (a port facing east has north on its positive side). The profile is symmetric about across = 0, so the
 * two ports of a connection, which face opposite ways, list the same points. Its id names the style and the points:
 * two ports connect only when their ids are equal.
 */
export function fenceWallProfile(resolved: ResolvedFenceWall) {
  const points: [number, number][] = [];
  const add = (across: number, up: number) => points.push([round(across), round(up)]);
  const height = num(resolved, "height");
  if (resolved.style === "rail-fence") {
    const rails = num(resolved, "rails"), railHeight = num(resolved, "rail.height"), depth = num(resolved, "rail.depth");
    for (let i = 1; i <= rails; i++) {
      const centre = (height * i) / (rails + 1);
      for (const up of [centre - railHeight / 2, centre + railHeight / 2]) for (const across of [-depth / 2, 0, depth / 2]) add(across, up);
    }
  } else {
    const sink = num(resolved, "sink"), base = num(resolved, "wall.base"), top = num(resolved, "wall.top");
    const copeHeight = num(resolved, "coping.height"), copeWidth = num(resolved, "coping.width"), under = height - copeHeight;
    for (const side of [-1, 1]) {
      add((side * base) / 2, -sink);
      add((side * top) / 2, under);
      add((side * copeWidth) / 2, under);
      add((side * copeWidth) / 2, height);
    }
    add(0, under);
    add(0, height);
  }
  const unique = [...new Map(points.map((p) => [p.join(","), p])).values()].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const cell = num(resolved, "cell");
  // The id names the grid too: pieces on cells of another size never share a joint, whatever their section.
  const id = `${resolved.style}.${sha256Text(canonicalJson({ style: resolved.style, cell, points: unique } as never)).slice(0, 12)}`;
  return { id, style: resolved.style, cell, points: unique };
}

export type FenceWallProfile = ReturnType<typeof fenceWallProfile>;

/** A port's profile points in the piece's frame at quarter turn 0. */
export function fenceWallPortPoints(profile: Pick<FenceWallProfile, "points">, direction: FenceWallDirection, cell: number): [number, number, number][] {
  const [dx, dz] = FENCE_WALL_VECTORS[direction];
  // across = up x outward: (0,1,0) x (dx,0,dz) = (dz, 0, -dx).
  return profile.points.map(([across, up]) => [round((dx * cell) / 2 + dz * across), up, round((dz * cell) / 2 - dx * across)]);
}

/** The connection description a kit carries: the grid, frame, turns, ports, profile, tolerances and overlap rule. */
export function fenceWallConnection(resolved: ResolvedFenceWall) {
  const cell = num(resolved, "cell");
  const profile = fenceWallProfile(resolved);
  return {
    schema: FENCE_WALL_CONNECTION_SCHEMA, family: FENCE_WALL_FAMILY, style: resolved.style,
    grid: { kind: "square-cells", cell, unit: "metre", cellAxes: ["+X", "+Z"] },
    frame: { axes: "gltf-right-handed-y-up", origin: "cell-centre-on-ground", east: "+X", north: "-Z", west: "-X", south: "+Z" },
    rotation: { about: "+Y", sense: "counter-clockwise", quarterTurns: [0, 1, 2, 3] },
    mirroring: { supported: false, reason: "every piece is symmetric about its arms: a mirror image is one of its quarter turns" },
    tolerance: { ...FENCE_WALL_TOLERANCE },
    overlap: "No face lies on a port plane and no geometry crosses the cell's boundary: two connected pieces meet in the same edge loop (the profile's points), with no gap, overlap or hidden face between them.",
    textures: "Tiling 1 m textures with U along each arm (the piece's own X or Z) and V up the sides, or out from the centre line on top: a port sits at U = cell / 2, a whole number of tiles from the centre, so colour is continuous across every connection at any quarter turn (under a half turn the pattern mirrors at the joint).",
    profile,
    pieces: Object.fromEntries(FENCE_WALL_PIECES.map((piece) => [piece, {
      ports: FENCE_WALL_PORTS[piece].map((direction) => ({ direction, anchor: fenceWallAnchor(direction, cell), profile: profile.id })),
      role: piece === "end" ? "closes a run" : piece === "straight" ? "continues a run" : `joins ${FENCE_WALL_PORTS[piece].length} runs`,
    }])),
  };
}

export type FenceWallConnection = ReturnType<typeof fenceWallConnection>;

export type FenceWallLayoutPlacement = FenceWallPlacement & { profile: string };
export interface FenceWallLayoutReport {
  connections: { from: string; to: string; direction: FenceWallDirection }[];
  /** A port facing a neighbour without the opposite port, or with another profile. */
  mismatches: { id: string; direction: FenceWallDirection; neighbor: string; reason: "no-port" | "profile" }[];
  /** A port facing an empty cell. */
  openEnds: { id: string; direction: FenceWallDirection }[];
}

/**
 * The reference layout evaluator, for previews and tests only: connections, mismatches and open ends of placements
 * on the grid. It rejects ids that are not tokens or repeat, fractional cells, doubly occupied cells, unknown pieces
 * and turns outside 0..3. Games and editors keep tile selection, placement legality, collision and traversal: a
 * rendered connection makes nothing passable.
 */
export function evaluateFenceWallLayout(placements: readonly FenceWallLayoutPlacement[]): FenceWallLayoutReport {
  if (!Array.isArray(placements) || placements.length > 4096) throw new Error("fence-wall layout must list at most 4096 placements");
  const byCell = new Map<string, FenceWallLayoutPlacement>(), ids = new Set<string>();
  for (const p of placements) {
    if (typeof p.id !== "string" || !ID.test(p.id) || ids.has(p.id)) throw new Error(`invalid or duplicate fence-wall placement id '${String(p.id)}'`);
    ids.add(p.id);
    if (!Array.isArray(p.cell) || p.cell.length !== 2 || !p.cell.every(Number.isSafeInteger)) throw new Error(`fence-wall placement '${p.id}': a cell is two integers`);
    if (typeof p.profile !== "string" || !p.profile) throw new Error(`fence-wall placement '${p.id}': a profile id is required`);
    fenceWallPorts(p.piece, p.turns);
    const key = p.cell.join(",");
    if (byCell.has(key)) throw new Error(`fence-wall cell ${key} is occupied twice`);
    byCell.set(key, p);
  }
  const report: FenceWallLayoutReport = { connections: [], mismatches: [], openEnds: [] };
  for (const p of [...placements].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const ports = fenceWallPorts(p.piece, p.turns);
    for (const direction of ports) {
      const [dx, dz] = FENCE_WALL_VECTORS[direction];
      const neighbor = byCell.get(`${p.cell[0] + dx},${p.cell[1] + dz}`);
      if (!neighbor) { report.openEnds.push({ id: p.id, direction }); continue; }
      if (!fenceWallPorts(neighbor.piece, neighbor.turns).includes(oppositeDirection(direction))) {
        report.mismatches.push({ id: p.id, direction, neighbor: neighbor.id, reason: "no-port" });
      } else if (neighbor.profile !== p.profile) {
        report.mismatches.push({ id: p.id, direction, neighbor: neighbor.id, reason: "profile" });
      } else if (p.id < neighbor.id) {
        report.connections.push({ from: p.id, to: neighbor.id, direction });
      }
    }
  }
  return report;
}

// ---------------------------------------------------------------------------------------------------- collision

export interface FenceWallProxy { name: string; center: [number, number, number]; size: [number, number, number] }

/**
 * A piece's collision proxies in its frame at quarter turn 0: its post or pier, and one box per arm from the post's
 * face (or the centre) to the port, as tall and as thick as the arm. For a game's content build; the game decides
 * what blocks.
 */
export function fenceWallProxies(resolved: ResolvedFenceWall, piece: FenceWallPiece): FenceWallProxy[] {
  const cell = num(resolved, "cell"), height = num(resolved, "height");
  const centre = centreWidth(resolved, piece);
  const out: FenceWallProxy[] = [];
  if (centre !== null) out.push({ name: resolved.style === "rail-fence" ? "post" : "pier", center: [0, round(height / 2), 0], size: [centre, round(height), centre] });
  const thick = resolved.style === "rail-fence" ? num(resolved, "rail.depth") : Math.max(num(resolved, "wall.base"), num(resolved, "coping.width"));
  // A fence's arms block from the ground to its top rail, a wall's to its coping.
  const top = resolved.style === "rail-fence" ? fenceWallProfile(resolved).points.at(-1)![1] : height;
  const through = piece === "straight" && centre === null;
  const from = centre === null ? 0 : centre / 2;
  const reach = cell / 2 - from;
  for (const direction of FENCE_WALL_PORTS[piece]) {
    if (through && direction === "west") continue;
    const [dx, dz] = FENCE_WALL_VECTORS[direction];
    const length = through ? cell : reach;
    const middle = through ? 0 : from + reach / 2;
    out.push({
      name: through ? "run" : `arm-${direction}`,
      center: [round(dx * middle), round(top / 2), round(dz * middle)],
      size: [round(dx ? length : thick), round(top), round(dz ? length : thick)],
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------- operations

const json = (id: string, kind: string, extra: object = {}) => ({ id, assetKinds: [kind], mediaTypes: ["application/json"], ...extra });
const glb = (id: string, kind: string, extra: object = {}) => ({ id, assetKinds: [kind], mediaTypes: ["model/gltf-binary"], ...extra });
const colour = { type: "string", pattern: "^#[0-9a-f]{6}$" };
const length = (min: number, max: number) => ({ type: "number", minimum: min, maximum: max });
const operation = (component: string, label: string, description: string, inputs: object[], output: object, parameterSchema: object): AssetOperationDescriptor =>
  createAssetOperationDescriptor({
    schemaVersion: 1, id: `recipe.fence-wall.${component}`, version: "1", category: "recipe.fence-wall", label, description,
    inputs, outputs: [output], parameterSchema: { type: "object", additionalProperties: false, ...parameterSchema },
  });
const placement = {
  type: "object", additionalProperties: false, required: ["id", "piece", "cell", "turns"],
  properties: {
    id: { type: "string", pattern: ID.source }, piece: { enum: [...FENCE_WALL_PIECES] },
    cell: { type: "array", minItems: 2, maxItems: 2, items: { type: "integer" } }, turns: { type: "integer", minimum: 0, maximum: 3 },
  },
};

/**
 * The family's operations: typed ports (piece meshes, a material set, a connection description, assembled scenes),
 * so workflow-editor connects only what fits, and JSON-Schema parameters, so it offers their controls. The component
 * build runs them through runAssetOperation (scripts/fence-wall-components.ts); a workflow runs the same
 * registrations through createAssetOperationWorkflowExecutor.
 */
export const FENCE_WALL_OPERATIONS = {
  piece: operation("piece", "Fence or wall: one piece", "One piece's geometry at quarter turn 0, its ports on the cell's edges, untextured: a placeholder material named by the style.", [],
    glb("output", "fence-wall-piece"), {
      required: ["style", "piece", "cell", "height", "sink", "cap"],
      properties: {
        style: { enum: [...FENCE_WALL_STYLES] }, piece: { enum: [...FENCE_WALL_PIECES] }, cell: length(1, 4), height: length(0.6, 2), sink: length(0, 0.3),
        cap: { enum: ["flat", "pitched"] }, rails: { type: "integer", minimum: 1, maximum: 3 }, railHeight: length(0.04, 0.3), railDepth: length(0.03, 0.2),
        post: { type: ["number", "null"] }, base: length(0.3, 1.2), top: length(0.2, 1), copingHeight: length(0.1, 0.4), copingWidth: length(0.2, 1.2),
        stones: { type: "integer", minimum: 2, maximum: 12 }, pier: { type: ["number", "null"] }, seed: { type: "integer", minimum: 0 },
      },
    }),
  materials: operation("materials", "Fence or wall: materials", "The style's textured material: the Outpost kit's wood or stone, tinted and weathered.", [],
    glb("output", "fence-wall-material-library"), {
      required: ["style", "texture", "tint", "weathering"],
      properties: { style: { enum: [...FENCE_WALL_STYLES] }, texture: { enum: ["wood", "stone"] }, tint: colour, weathering: length(0, 1) },
    }),
  connection: operation("connection", "Fence or wall: connection description", "The style's grid, frame, turns, ports and port profile, checked against every piece's own port points.",
    [glb("pieces", "fence-wall-piece", { cardinality: { min: 1, max: FENCE_WALL_PIECES.length } })], json("output", "fence-wall-connection"), {
      required: ["connection"], properties: { connection: { type: "object" } },
    }),
  assembly: operation("assembly", "Fence or wall: assembly", "Placed pieces given their material: one piece, or a preview layout of many.",
    [glb("pieces", "fence-wall-piece", { cardinality: { min: 1, max: FENCE_WALL_PIECES.length } }), glb("materials", "fence-wall-material-library")],
    glb("output", "scene"), {
      required: ["key", "cell", "placements"],
      properties: { key: { type: "string" }, cell: length(1, 4), placements: { type: "array", minItems: 1, maxItems: 4096, items: placement } },
    }),
  descriptor: operation("descriptor", "Fence or wall: descriptor", "The style's descriptor: its connection description, and per piece and preview its ports, levels, bounds and collision proxies.",
    [json("connection", "fence-wall-connection"), glb("assemblies", "scene", { cardinality: { min: 1, max: 64 } })], json("output", "fence-wall-descriptor"), {
      required: ["variant", "entries"], properties: { variant: { type: "string" }, entries: { type: "array" } },
    }),
} as const satisfies Record<string, AssetOperationDescriptor>;
