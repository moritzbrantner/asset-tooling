// The field path tile family (#143, docs/field-path-tiles.md): a 2D tile family of a dirt path through a field, the
// sixteen edge pieces on square cells, textured so that two tiles agreeing on an edge continue each other's pixels.
//
// - The typed parameter manifest (assets/recipes/field-path-tiles.json, schema field-path-tiles-recipe-v1) and its
//   validation, in the Outpost house family's format (src/outpost-house-recipe.ts, #1004) until #1042 settles the
//   shared one.
// - The connection description: the edge rule (a piece's four bits say whether the path crosses each edge's
//   midpoint), pixel-centred sampling, logical quarter turns that redraw rather than rotate (the furrows and the light
//   are fixed to the world), no mirroring, and the appearance every connected tile shares.
// - The tile renderer (`fieldPathTilePixels`): every pattern is a function of the pixel's position in the world,
//   repeating once per tile, and the path's distance field reaches no further than 0.45 of a tile from a tile's
//   centre, so an edge's pixels depend on that edge's port alone.
// - An independent renderer of whole layouts in world coordinates (`renderFieldPathLayout`): paths between cell
//   centres, not pieces. Tests compare it with assembled tiles; nothing in the build uses it.
// - The reference evaluator, the operations (tile, composition) and the component stages: each tile is a component,
//   the atlas and every preview another, through buildComponents (src/component-builds.ts, #139).
import path from "node:path";
import { readFile } from "node:fs/promises";
import { resolveAssetObject, storeAssetObject, type AssetOperationRunRegistration } from "./asset-store.js";
import { canonicalJson } from "./canonical.js";
import { buildComponents, type ComponentBuildOptions, type ComponentStage } from "./component-builds.js";
import { sha256Bytes, sha256Text } from "./hash.js";
import { encodeRgba8Image, parseRgba8Image, RGBA8_IMAGE_MEDIA_TYPE, type Rgba8Image } from "./image-rgba8.js";
import { createAssetOperationDescriptor, normalizeAssetOperationResult, parseAssetRef, type AssetOperationDescriptor, type AssetRef, type CanonicalJsonObject } from "./operations.js";
import { SPRITE_ATLAS_OPERATION, executeSpriteAtlasOperation } from "./sprite-atlas-operations.js";

export const FIELD_PATH_FAMILY = "field-path";
export const FIELD_PATH_RECIPE_SCHEMA = "field-path-tiles-recipe-v1";
export const FIELD_PATH_CONNECTION_SCHEMA = "field-path-connection-v1";
export const FIELD_PATH_MANIFEST = "assets/recipes/field-path-tiles.json";
/** The edges in a code's bit order: clockwise from north. A quarter turn clockwise moves each bit one place on. */
export const FIELD_PATH_EDGES = ["north", "east", "south", "west"] as const;
export type FieldPathEdge = (typeof FIELD_PATH_EDGES)[number];
/** Every code, field (0000) to crossroads (1111). */
export const FIELD_PATH_CODES = Object.freeze(Array.from({ length: 16 }, (_, i) => i.toString(2).padStart(4, "0")));
export const FIELD_PATH_OWNERS = ["tiles", "ends"] as const;
export type FieldPathOwner = (typeof FIELD_PATH_OWNERS)[number];
/** How far a tile's own drawing may reach from its centre (in tiles): short of the neighbours' centre lines. */
export const FIELD_PATH_REACH = 0.45;
/** Image space: x right, y down. North is -y. */
const EDGE_VECTOR: Record<FieldPathEdge, [number, number]> = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] };
const LIGHT: Record<string, [number, number]> = { "north-west": [-1, -1], "north-east": [1, -1], "south-east": [1, 1], "south-west": [-1, 1] };

// ---------------------------------------------------------------------------------------------------- the manifest

interface ParamBase { key: string; label: string; help: string; component: FieldPathOwner }
export type FieldPathParamSpec =
  | (ParamBase & { kind: "number"; min: number; max: number; step: number; default: number; unit?: string })
  | (ParamBase & { kind: "choice"; options: string[]; default: string })
  | (ParamBase & { kind: "colour"; default: string });
export interface FieldPathSeedGroup { id: string; label: string; help: string; components: FieldPathOwner[]; default: number }
export interface FieldPathVariant { label: string; description: string; params: Record<string, unknown>; seeds?: Record<string, number> }
export interface FieldPathPreview { label: string; description: string; rows: string[][] }
export interface FieldPathManifest {
  schema: typeof FIELD_PATH_RECIPE_SCHEMA;
  family: typeof FIELD_PATH_FAMILY;
  label: string;
  description: string;
  version: number;
  seedGroups: FieldPathSeedGroup[];
  parameters: FieldPathParamSpec[];
  variants: Record<string, FieldPathVariant>;
  previews: Record<string, FieldPathPreview>;
}

const TOKEN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HEX = /^#[0-9a-f]{6}$/;
const CODE = /^[01]{4}$/;
const SEED_MAX = 2 ** 31 - 1;
export const FIELD_PATH_SEED_GROUPS = ["edge", "ground"] as const;
export type FieldPathSeedGroupId = (typeof FIELD_PATH_SEED_GROUPS)[number];
const REQUIRED_KEYS = ["size", "path.width", "path.edge", "path.wobble", "path.ruts", "field.rows", "field.direction", "light", "end.turn",
  "palette.field", "palette.furrow", "palette.path", "palette.rut"] as const;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export class FieldPathManifestError extends Error {
  constructor(at: string, message: string) { super(`${at}: ${message}`); this.name = "FieldPathManifestError"; }
}
function exactKeys(value: Record<string, unknown>, required: string[], optional: string[], at: string) {
  for (const key of required) if (!Object.hasOwn(value, key)) throw new FieldPathManifestError(at, `missing '${key}'`);
  for (const key of Object.keys(value)) if (!required.includes(key) && !optional.includes(key)) throw new FieldPathManifestError(`${at}.${key}`, "is not a known field");
}
function text(value: unknown, at: string) {
  if (typeof value !== "string" || !value.trim()) throw new FieldPathManifestError(at, "must be a non-empty string");
}
function checkValue(spec: FieldPathParamSpec, value: unknown, at: string) {
  if (spec.kind === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) throw new FieldPathManifestError(at, "must be a number");
    if (value < spec.min) throw new FieldPathManifestError(at, `${value} is below the minimum ${spec.min}`);
    if (value > spec.max) throw new FieldPathManifestError(at, `${value} is above the maximum ${spec.max}`);
    const steps = (value - spec.min) / spec.step;
    if (Math.abs(steps - Math.round(steps)) > 1e-9) throw new FieldPathManifestError(at, `${value} is not on the ${spec.step} step from ${spec.min}`);
  } else if (spec.kind === "choice") {
    if (typeof value !== "string" || !spec.options.includes(value)) throw new FieldPathManifestError(at, `must be one of ${spec.options.join(", ")}`);
  } else if (typeof value !== "string" || !HEX.test(value)) {
    throw new FieldPathManifestError(at, "must be a #rrggbb sRGB colour (lowercase)");
  }
}
function checkSpec(value: unknown, at: string): FieldPathParamSpec {
  if (!isObject(value)) throw new FieldPathManifestError(at, "must be an object");
  const base = ["key", "label", "help", "component", "kind", "default"];
  if (value.kind === "number") exactKeys(value, [...base, "min", "max", "step"], ["unit"], at);
  else if (value.kind === "choice") exactKeys(value, [...base, "options"], [], at);
  else if (value.kind === "colour") exactKeys(value, base, [], at);
  else throw new FieldPathManifestError(`${at}.kind`, "must be number, choice or colour");
  if (typeof value.key !== "string" || !/^[a-z]+(?:\.[a-z]+)?$/.test(value.key)) throw new FieldPathManifestError(`${at}.key`, "must be a lowercase key, at most one dot");
  text(value.label, `${at}.label`);
  text(value.help, `${at}.help`);
  if (!(FIELD_PATH_OWNERS as readonly unknown[]).includes(value.component)) throw new FieldPathManifestError(`${at}.component`, `must be one of ${FIELD_PATH_OWNERS.join(", ")}`);
  if (value.kind === "number") {
    for (const field of ["min", "max", "step"]) if (typeof value[field] !== "number" || !Number.isFinite(value[field])) throw new FieldPathManifestError(`${at}.${field}`, "must be a number");
    if (!((value.step as number) > 0) || (value.min as number) > (value.max as number)) throw new FieldPathManifestError(at, "needs min <= max and a positive step");
  }
  if (value.kind === "choice" && (!Array.isArray(value.options) || !value.options.length || !value.options.every((o) => typeof o === "string" && TOKEN.test(o)))) {
    throw new FieldPathManifestError(`${at}.options`, "must list lowercase tokens");
  }
  const spec = value as unknown as FieldPathParamSpec;
  checkValue(spec, value.default, `${at}.default`);
  return spec;
}
function checkSeed(value: unknown, at: string) {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > SEED_MAX) throw new FieldPathManifestError(at, `must be an integer seed 0..${SEED_MAX}`);
}

/**
 * The manifest, validated: unknown fields, parameters, seed groups and values, out-of-range and off-step numbers and
 * unknown choices fail with the offending JSON path, before anything runs; every variant is resolved (its reach checked)
 * and every preview evaluated: a layout whose neighbours disagree on an edge, or whose path leaves it, fails.
 */
export function validateFieldPathManifest(value: unknown): FieldPathManifest {
  if (!isObject(value)) throw new FieldPathManifestError("$", "must be an object");
  exactKeys(value, ["schema", "family", "label", "description", "version", "seedGroups", "parameters", "variants", "previews"], [], "$");
  if (value.schema !== FIELD_PATH_RECIPE_SCHEMA) throw new FieldPathManifestError("$.schema", `must be ${FIELD_PATH_RECIPE_SCHEMA}`);
  if (value.family !== FIELD_PATH_FAMILY) throw new FieldPathManifestError("$.family", `must be ${FIELD_PATH_FAMILY}`);
  text(value.label, "$.label");
  text(value.description, "$.description");
  if (!Number.isInteger(value.version) || (value.version as number) < 1) throw new FieldPathManifestError("$.version", "must be a positive integer");
  if (!Array.isArray(value.parameters) || !value.parameters.length) throw new FieldPathManifestError("$.parameters", "must list parameters");
  const specs = value.parameters.map((spec, index) => checkSpec(spec, `$.parameters[${index}]`));
  const keys = specs.map((spec) => spec.key);
  const duplicate = keys.find((key, index) => keys.indexOf(key) !== index);
  if (duplicate) throw new FieldPathManifestError("$.parameters", `declares '${duplicate}' twice`);
  for (const required of REQUIRED_KEYS) if (!keys.includes(required)) throw new FieldPathManifestError("$.parameters", `must declare '${required}'`);
  if (!Array.isArray(value.seedGroups)) throw new FieldPathManifestError("$.seedGroups", "must be a list");
  value.seedGroups.forEach((group, index) => {
    const at = `$.seedGroups[${index}]`;
    if (!isObject(group)) throw new FieldPathManifestError(at, "must be an object");
    exactKeys(group, ["id", "label", "help", "components", "default"], [], at);
    if (typeof group.id !== "string" || !TOKEN.test(group.id)) throw new FieldPathManifestError(`${at}.id`, "must be a lowercase token");
    text(group.label, `${at}.label`);
    text(group.help, `${at}.help`);
    if (!Array.isArray(group.components) || !group.components.length || !group.components.every((c) => (FIELD_PATH_OWNERS as readonly unknown[]).includes(c))) {
      throw new FieldPathManifestError(`${at}.components`, `must list components of ${FIELD_PATH_OWNERS.join(", ")}`);
    }
    checkSeed(group.default, `${at}.default`);
  });
  const groupIds = (value.seedGroups as { id: string }[]).map((g) => g.id).sort();
  if (canonicalJson(groupIds) !== canonicalJson([...FIELD_PATH_SEED_GROUPS])) throw new FieldPathManifestError("$.seedGroups", `must declare exactly ${FIELD_PATH_SEED_GROUPS.join(", ")}`);
  if (!isObject(value.previews) || !Object.keys(value.previews).length) throw new FieldPathManifestError("$.previews", "must name preview layouts");
  for (const [id, preview] of Object.entries(value.previews)) {
    const at = `$.previews.${id}`;
    if (!TOKEN.test(id)) throw new FieldPathManifestError(at, "preview ids are lowercase tokens");
    if (!isObject(preview)) throw new FieldPathManifestError(at, "must be an object");
    exactKeys(preview, ["label", "description", "rows"], [], at);
    text(preview.label, `${at}.label`);
    text(preview.description, `${at}.description`);
    let report: FieldPathLayoutReport;
    try {
      report = evaluateFieldPathLayout(preview.rows);
    } catch (error) {
      throw new FieldPathManifestError(`${at}.rows`, error instanceof Error ? error.message : String(error));
    }
    if (report.mismatches.length || report.openEdges.length) throw new FieldPathManifestError(`${at}.rows`, `do not connect: ${canonicalJson({ mismatches: report.mismatches, openEdges: report.openEdges } as never)}`);
  }
  if (!isObject(value.variants) || !Object.keys(value.variants).length) throw new FieldPathManifestError("$.variants", "must name variants");
  const manifest = value as unknown as FieldPathManifest;
  for (const [id, variant] of Object.entries(value.variants)) {
    const at = `$.variants.${id}`;
    if (!TOKEN.test(id)) throw new FieldPathManifestError(at, "variant ids are lowercase tokens");
    if (!isObject(variant)) throw new FieldPathManifestError(at, "must be an object");
    exactKeys(variant, ["label", "description", "params"], ["seeds"], at);
    text(variant.label, `${at}.label`);
    text(variant.description, `${at}.description`);
    if (!isObject(variant.params)) throw new FieldPathManifestError(`${at}.params`, "must be an object");
    resolveFieldPath(manifest, { variant: id });
  }
  return manifest;
}

export function fieldPathParameters(manifest: FieldPathManifest) {
  return {
    schema: "field-path-parameters-v1", family: manifest.family, version: manifest.version, parameters: manifest.parameters, seedGroups: manifest.seedGroups,
    variants: Object.fromEntries(Object.entries(manifest.variants).map(([id, v]) => [id, { label: v.label, description: v.description }])),
    previews: Object.fromEntries(Object.entries(manifest.previews).map(([id, p]) => [id, { label: p.label, description: p.description, cells: p.rows.length * (p.rows[0]?.length ?? 0) }])),
    pieces: FIELD_PATH_CODES.map((code) => ({ piece: `path.${code}`, code, role: fieldPathRole(code), ports: fieldPathPorts(code) })),
  };
}

// ---------------------------------------------------------------------------------------------------- requests

export interface FieldPathRequest { variant?: string; set?: Record<string, unknown>; seeds?: Partial<Record<FieldPathSeedGroupId, number>> }
export interface ResolvedFieldPath { params: Record<string, unknown>; seeds: Record<FieldPathSeedGroupId, number> }

/** Fill a request from its variant and the defaults; every value is checked, and the path's reach against the tile. */
export function resolveFieldPath(manifest: FieldPathManifest, request: FieldPathRequest = {}): ResolvedFieldPath {
  const variant = request.variant === undefined ? undefined : manifest.variants[request.variant];
  if (request.variant !== undefined && !variant) throw new Error(`no field-path variant '${request.variant}'`);
  const at = request.variant === undefined ? "$.request" : `$.variants.${request.variant}`;
  const specs = new Map(manifest.parameters.map((spec) => [spec.key, spec]));
  for (const [source, values] of [[`${at}.params`, variant?.params ?? {}], ["$.request.set", request.set ?? {}]] as const) {
    for (const [key, v] of Object.entries(values)) {
      const spec = specs.get(key);
      if (!spec) throw new FieldPathManifestError(`${source}.${key}`, "is not a parameter of the family");
      checkValue(spec, v, `${source}.${key}`);
    }
  }
  const pick = (key: string, fallback: unknown) => request.set && Object.hasOwn(request.set, key) ? request.set[key]
    : variant && Object.hasOwn(variant.params, key) ? variant.params[key] : fallback;
  const params = Object.fromEntries(manifest.parameters.map((spec): [string, unknown] => [spec.key, pick(spec.key, spec.default)]).sort(([a], [b]) => (a < b ? -1 : 1)));
  const seeds = {} as Record<FieldPathSeedGroupId, number>;
  for (const group of manifest.seedGroups) {
    const requested = request.seeds?.[group.id as FieldPathSeedGroupId];
    const value = requested ?? variant?.seeds?.[group.id] ?? group.default;
    checkSeed(value, `${requested == null ? at : "$.request"}.seeds.${group.id}`);
    seeds[group.id as FieldPathSeedGroupId] = value;
  }
  for (const [source, values] of [["$.request.seeds", request.seeds ?? {}], [`${at}.seeds`, variant?.seeds ?? {}]] as const) {
    for (const key of Object.keys(values)) if (!(FIELD_PATH_SEED_GROUPS as readonly string[]).includes(key)) throw new FieldPathManifestError(`${source}.${key}`, "is not a seed group");
  }
  const n = (key: string) => params[key] as number;
  const reach = Math.max(n("path.width") / 2, n("end.turn")) + n("path.edge") + n("path.wobble");
  if (reach > FIELD_PATH_REACH + 1e-9) throw new FieldPathManifestError(at, `the path reaches ${Math.round(reach * 1000) / 1000} of a tile from its centre line, more than ${FIELD_PATH_REACH}: narrower, softer or calmer`);
  return { params, seeds };
}

/** What every tile reads: the appearance the whole family shares. Its id is part of every port's identity. */
export function fieldPathAppearance(resolved: ResolvedFieldPath) {
  const p = resolved.params, n = (key: string) => p[key] as number;
  const appearance = {
    size: n("size"), width: n("path.width"), edge: n("path.edge"), wobble: n("path.wobble"), ruts: n("path.ruts"), rows: n("field.rows"),
    direction: p["field.direction"] as "north-south" | "east-west", light: p.light as string,
    palette: { field: p["palette.field"] as string, furrow: p["palette.furrow"] as string, path: p["palette.path"] as string, rut: p["palette.rut"] as string },
    seeds: { ground: resolved.seeds.ground, edge: resolved.seeds.edge },
  };
  return { ...appearance, id: `field-path.${sha256Text(canonicalJson(appearance as never)).slice(0, 12)}` };
}
export type FieldPathAppearance = ReturnType<typeof fieldPathAppearance>;
/** A tile's arguments: the shared appearance, its piece and (an end only) its turning circle. */
export type FieldPathTileArguments = { appearance: FieldPathAppearance; code: string; turn: number };

export function fieldPathTileArguments(resolved: ResolvedFieldPath, code: string): FieldPathTileArguments {
  return { appearance: fieldPathAppearance(resolved), code: checkCode(code), turn: fieldPathRole(code) === "end" ? (resolved.params["end.turn"] as number) : 0 };
}

// ---------------------------------------------------------------------------------------------------- connections

function checkCode(value: unknown): string {
  if (typeof value !== "string" || !CODE.test(value)) throw new Error("a field-path piece is four bits in north, east, south, west order");
  return value;
}
/** The edges a piece's path crosses. */
export function fieldPathPorts(code: string): FieldPathEdge[] {
  return FIELD_PATH_EDGES.filter((_, i) => checkCode(code)[i] === "1");
}
export function fieldPathRole(code: string) {
  const ports = fieldPathPorts(code);
  if (ports.length === 0) return "field";
  if (ports.length === 1) return "end";
  if (ports.length === 3) return "tee";
  if (ports.length === 4) return "cross";
  return code === "1010" || code === "0101" ? "straight" : "bend";
}
/**
 * The piece a turn makes: clockwise quarter turns move north's bit to east, east's to south and so on. Mirroring is
 * refused: the light and the furrows are fixed to the world, so a mirrored tile would be lit and ploughed wrongly.
 */
export function turnFieldPath(value: unknown, { quarterTurns, mirror }: { quarterTurns: number; mirror: boolean }): string {
  const code = checkCode(value);
  if (mirror !== false) throw new Error("field-path tiles cannot be mirrored: the light and the furrows are fixed to the world");
  if (!Number.isSafeInteger(quarterTurns) || quarterTurns < 0 || quarterTurns > 3) throw new Error("quarterTurns must be 0..3");
  return code.slice(4 - quarterTurns) + code.slice(0, 4 - quarterTurns);
}
const OPPOSITE: Record<FieldPathEdge, FieldPathEdge> = { north: "south", east: "west", south: "north", west: "east" };

/** The connection description every tile carries in its AssetRef's metadata, and the family's in a listing. */
export function fieldPathConnection(appearance: FieldPathAppearance, code: string) {
  const ports = Object.fromEntries(FIELD_PATH_EDGES.map((edge, i) => [edge, code[i] === "1" ? "path" : "field"]));
  return {
    schema: FIELD_PATH_CONNECTION_SCHEMA, family: FIELD_PATH_FAMILY, id: `path.${code}`, code, role: fieldPathRole(code),
    rule: "edges", ports, appearance: appearance.id,
    dimensions: { pixels: [appearance.size, appearance.size], cells: [1, 1] }, unit: "cell", origin: [0, 0], axes: "right-down", sampling: "pixel-centres",
    rotation: { logical: "clockwise-quarter-turns", pixels: "redrawn" }, mirroring: false,
  };
}
export type FieldPathConnection = ReturnType<typeof fieldPathConnection>;

/** The family-level description (what docs/field-path-tiles.md states) for a listing or a descriptor. */
export function fieldPathFamilyConnection(appearance: FieldPathAppearance) {
  return {
    schema: FIELD_PATH_CONNECTION_SCHEMA, family: FIELD_PATH_FAMILY, rule: "edges", appearance: appearance.id,
    cell: { pixels: [appearance.size, appearance.size], origin: [0, 0], axes: "right-down", sampling: "pixel-centres" },
    ports: "A piece's code lists north, east, south and west: 1 where the path crosses that edge's midpoint, at the family's width. Two neighbours connect when their facing ports agree and they share the appearance.",
    rotation: "Logical clockwise quarter turns (turnFieldPath). Pixels are redrawn, never rotated: the furrows and the light are fixed to the world.",
    mirroring: "Refused: a mirrored tile would be lit from the wrong side.",
    boundary: `Every pattern repeats once per tile in world space and a tile draws nothing beyond ${FIELD_PATH_REACH} of a tile from its centre lines, so an edge's pixels depend on its port alone.`,
    pieces: Object.fromEntries(FIELD_PATH_CODES.map((code) => [`path.${code}`, { role: fieldPathRole(code), ports: fieldPathPorts(code) }])),
  };
}

/** Read a tile's connection from its original sprite ref (an atlas keeps it); never from packing rectangles. */
export function readFieldPathConnection(value: unknown): FieldPathConnection {
  const ref = parseAssetRef(value);
  if (ref.kind !== "image" || ref.mediaType !== RGBA8_IMAGE_MEDIA_TYPE) throw new Error("a field-path connection is read from the original RGBA8 tile ref");
  const connection = ref.metadata.connection as unknown as FieldPathConnection | undefined;
  if (!connection || connection.schema !== FIELD_PATH_CONNECTION_SCHEMA || connection.family !== FIELD_PATH_FAMILY) throw new Error("the ref carries no field-path connection");
  const code = checkCode(connection.code);
  const expected = fieldPathConnection({ id: connection.appearance, size: connection.dimensions.pixels[0] } as FieldPathAppearance, code);
  if (canonicalJson(connection as never) !== canonicalJson(expected as never) || ref.metadata.width !== connection.dimensions.pixels[0] || ref.metadata.height !== connection.dimensions.pixels[1]) {
    throw new Error("field-path connection has invalid ports, id, dimensions, origin or orientation permissions");
  }
  return connection;
}

/** Whether `second` may sit beside `first` across `edge`: the same appearance and size, and the facing ports agree. */
export function canConnectFieldPaths(first: unknown, second: unknown, edge: FieldPathEdge): boolean {
  if (!Object.hasOwn(OPPOSITE, edge)) throw new Error("edge must be north, east, south or west");
  const a = readFieldPathConnection(first), b = readFieldPathConnection(second);
  return a.appearance === b.appearance && canonicalJson(a.dimensions) === canonicalJson(b.dimensions) && a.ports[edge] === b.ports[OPPOSITE[edge]];
}

/** Validate a selected family once, before either lookup or composition. */
function indexFieldPathTiles(values: readonly unknown[]): Map<string, AssetRef> {
  if (!Array.isArray(values) || values.length < 1 || values.length > 16) throw new Error("a selected field-path family holds 1..16 tiles");
  const refs = values.map(parseAssetRef), connections = refs.map(readFieldPathConnection);
  const indexed = new Map<string, AssetRef>();
  for (const [index, c] of connections.entries()) {
    if (indexed.has(c.code)) throw new Error(`duplicate field-path piece '${c.id}'`);
    if (c.appearance !== connections[0]!.appearance || canonicalJson(c.dimensions) !== canonicalJson(connections[0]!.dimensions)) throw new Error("the selected field-path family mixes appearances or sizes");
    indexed.set(c.code, refs[index]!);
  }
  return indexed;
}

/** A piece from a selected family: duplicates, mixed appearances or sizes and an absent combination fail. */
export function findFieldPathTile(values: readonly unknown[], wanted: unknown): AssetRef {
  const code = checkCode(wanted);
  const ref = indexFieldPathTiles(values).get(code);
  if (!ref) throw new Error(`the selected field-path family has no piece 'path.${code}'`);
  return ref;
}

export interface FieldPathLayoutReport {
  connections: number;
  mismatches: { cell: [number, number]; edge: FieldPathEdge; neighbor: [number, number]; ours: string; theirs: string }[];
  /** A path crossing the layout's border. */
  openEdges: { cell: [number, number]; edge: FieldPathEdge }[];
}

/** The reference evaluator over a rectangular layout of codes (rows top to bottom). Previews and tests only. */
export function evaluateFieldPathLayout(rows: unknown): FieldPathLayoutReport {
  if (!Array.isArray(rows) || !rows.length || rows.length > 256) throw new Error("a field-path layout is 1..256 rows");
  const width = Array.isArray(rows[0]) ? rows[0].length : 0;
  if (!width || width > 256 || !rows.every((row) => Array.isArray(row) && row.length === width)) throw new Error("a field-path layout's rows are equally long lists of codes");
  const codes = (rows as unknown[][]).map((row) => row.map(checkCode));
  const report: FieldPathLayoutReport = { connections: 0, mismatches: [], openEdges: [] };
  for (let y = 0; y < codes.length; y++) for (let x = 0; x < width; x++) {
    FIELD_PATH_EDGES.forEach((edge, i) => {
      const [dx, dy] = EDGE_VECTOR[edge];
      const nx = x + dx, ny = y + dy, ours = codes[y]![x]![i]!;
      if (nx < 0 || ny < 0 || nx >= width || ny >= codes.length) { if (ours === "1") report.openEdges.push({ cell: [x, y], edge }); return; }
      const theirs = codes[ny]![nx]![FIELD_PATH_EDGES.indexOf(OPPOSITE[edge])]!;
      if (ours !== theirs) report.mismatches.push({ cell: [x, y], edge, neighbor: [nx, ny], ours, theirs });
      else if (ours === "1" && (dx > 0 || dy > 0)) report.connections++;
    });
  }
  return report;
}

// ---------------------------------------------------------------------------------------------------- pixels

const hex = (colour: string): [number, number, number] => [1, 3, 5].map((i) => Number.parseInt(colour.slice(i, i + 2), 16) / 255) as [number, number, number];
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (e0: number, e1: number, v: number) => { const t = clamp01((v - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** A lattice value in [0, 1) from integer coordinates and a seed (integer mixing only: the same on every engine). */
function lattice(seed: number, x: number, y: number) {
  let h = Math.imul(seed ^ 0x2545f491, 0x9e3779b1) ^ Math.imul(x | 0, 0x85ebca77) ^ Math.imul(y | 0, 0xc2b2ae3d);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
/** Value noise with `cells` lattice cells per tile, repeating once per tile: (u, v) in tiles, any cell of the world. */
function periodicNoise(seed: number, cells: number, u: number, v: number) {
  const gx = u * cells, gy = v * cells, ix = Math.floor(gx), iy = Math.floor(gy);
  const fx = gx - ix, fy = gy - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const x0 = mod(ix, cells), x1 = mod(ix + 1, cells), y0 = mod(iy, cells), y1 = mod(iy + 1, cells);
  const a = lattice(seed, x0, y0) * (1 - sx) + lattice(seed, x1, y0) * sx;
  const b = lattice(seed, x0, y1) * (1 - sx) + lattice(seed, x1, y1) * sx;
  return a * (1 - sy) + b * sy;
}
function fbm(seed: number, base: number, octaves: number, u: number, v: number) {
  let total = 0, weight = 0, amplitude = 1;
  for (let o = 0; o < octaves; o++) { total += amplitude * periodicNoise(seed + o * 7919, base << o, u, v); weight += amplitude; amplitude *= 0.5; }
  return total / weight;
}
function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay, t = clamp01(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** The path's centre lines near a point: segments (x0, y0, x1, y1) and discs (x, y, extra radius), in some frame. */
export interface PathShape { segments: [number, number, number, number][]; discs: [number, number, number][] }

/**
 * One pixel's colour (linear 0..1 sRGB components) at world position (u, v) in tiles, given the path's distance
 * function `distance(u, v)`: the field (furrows fixed to the world), the path (its wandering soft edge, ruts along its
 * centre lines, its bank shaded by the world's light). Shared by the tile renderer and the layout renderer, which
 * differ only in how they find the path's centre lines (a piece's own, or the layout's between cell centres).
 */
function shade(a: FieldPathAppearance, u: number, v: number, distance: (u: number, v: number) => number, pixel: number): [number, number, number] {
  const half = a.width / 2;
  const mask = (x: number, y: number) => {
    const d = distance(x, y);
    if (d >= half + a.edge + a.wobble) return 0;
    const wobble = a.wobble ? (fbm(a.seeds.edge, 4, 2, x, y) - 0.5) * 2 * a.wobble : 0;
    return 1 - smooth(half - a.edge, half + a.edge, d + wobble);
  };
  const m = mask(u, v);
  // The bank: the mask's slope against the light. Zero wherever the path is out of reach, so far pixels never vary.
  let bank = 0;
  if (m > 0 || distance(u, v) < half + a.edge + a.wobble + pixel) {
    const gx = (mask(u + pixel, v) - mask(u - pixel, v)) / (2 * pixel), gy = (mask(u, v + pixel) - mask(u, v - pixel)) / (2 * pixel);
    const [lx, ly] = LIGHT[a.light]!;
    bank = Math.max(-1, Math.min(1, ((gx * lx + gy * ly) / Math.SQRT2) * a.edge * 1.6));
  }
  const ground = fbm(a.seeds.ground, 6, 3, u, v);
  const [field, furrow, earth, rut] = [hex(a.palette.field), hex(a.palette.furrow), hex(a.palette.path), hex(a.palette.rut)];
  let rows = 0;
  if (a.rows) {
    const s = mod((a.direction === "north-south" ? u : v) * a.rows, 1);
    rows = 1 - smooth(0.18, 0.42, Math.abs(s - 0.5));
  }
  const fieldTone = 0.86 + ground * 0.28;
  const outside = [0, 1, 2].map((i) => (field[i]! * (1 - rows) + furrow[i]! * rows) * fieldTone);
  let ruts = 0;
  if (m > 0 && a.ruts > 0) {
    const d = distance(u, v), r = half * 0.48, w = half * 0.16;
    ruts = (1 - smooth(0, w, Math.abs(d - r))) * a.ruts;
  }
  const pathTone = 0.9 + (fbm(a.seeds.ground + 101, 12, 2, u, v) - 0.5) * 0.24;
  const inside = [0, 1, 2].map((i) => (earth[i]! * (1 - ruts) + rut[i]! * ruts) * pathTone);
  const light = 1 + bank * 0.35;
  return [0, 1, 2].map((i) => clamp01((outside[i]! * (1 - m) + inside[i]! * m) * light)) as [number, number, number];
}

function distanceTo(shape: PathShape) {
  return (u: number, v: number) => {
    let d = Infinity;
    for (const [ax, ay, bx, by] of shape.segments) d = Math.min(d, segmentDistance(u, v, ax, ay, bx, by));
    for (const [cx, cy, extra] of shape.discs) d = Math.min(d, Math.hypot(u - cx, v - cy) - extra);
    return d;
  };
}

/** A piece's own centre lines in its tile (0..1 in both axes): a half segment from the centre to each port. */
function pieceShape(args: FieldPathTileArguments, ox = 0, oy = 0): PathShape {
  const segments = fieldPathPorts(args.code).map((edge): [number, number, number, number] => {
    const [dx, dy] = EDGE_VECTOR[edge];
    return [ox + 0.5, oy + 0.5, ox + 0.5 + dx / 2, oy + 0.5 + dy / 2];
  });
  const half = args.appearance.width / 2;
  return { segments, discs: args.turn > half ? [[ox + 0.5, oy + 0.5, args.turn - half]] : [] };
}

/** One tile's pixels, sampled at pixel centres, at world cell (0, 0): opaque sRGB8. */
export function fieldPathTilePixels(args: FieldPathTileArguments): Rgba8Image {
  const size = args.appearance.size, pixels = Buffer.alloc(size * size * 4);
  const distance = distanceTo(pieceShape(args));
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const colour = shade(args.appearance, (i + 0.5) / size, (j + 0.5) / size, distance, 0.5 / size);
    const at = (j * size + i) * 4;
    pixels[at] = Math.round(colour[0] * 255); pixels[at + 1] = Math.round(colour[1] * 255); pixels[at + 2] = Math.round(colour[2] * 255); pixels[at + 3] = 255;
  }
  return { width: size, height: size, pixels };
}

/**
 * A whole layout drawn in world coordinates, independently of the pieces: the path's centre lines run between the
 * centres of cells whose facing ports both say path, half way to the edge where a port faces the layout's border or a
 * disagreeing neighbour, and a dead end's turning circle sits on its cell's centre. `origin` places the layout's top-left
 * cell in the world (negative cells included). Tests compare it with assembled tiles; the build never uses it.
 */
export function renderFieldPathLayout(appearance: FieldPathAppearance, rows: string[][], { turn = 0, origin = [0, 0] as [number, number] } = {}): Rgba8Image {
  const size = appearance.size, height = rows.length, width = rows[0]!.length, half = appearance.width / 2;
  const shape: PathShape = { segments: [], discs: [] };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const code = rows[y]![x]!, cx = origin[0] + x + 0.5, cy = origin[1] + y + 0.5;
    if (fieldPathRole(code) === "end" && turn > half) shape.discs.push([cx, cy, turn - half]);
    FIELD_PATH_EDGES.forEach((edge, i) => {
      if (code[i] !== "1") return;
      const [dx, dy] = EDGE_VECTOR[edge], nx = x + dx, ny = y + dy;
      const theirs = nx >= 0 && ny >= 0 && nx < width && ny < height ? rows[ny]![nx]![FIELD_PATH_EDGES.indexOf(OPPOSITE[edge])] : "0";
      if (theirs === "1") { if (dx > 0 || dy > 0) shape.segments.push([cx, cy, cx + dx, cy + dy]); }
      else shape.segments.push([cx, cy, cx + dx / 2, cy + dy / 2]);
    });
  }
  const distance = distanceTo(shape), pixels = Buffer.alloc(width * size * height * size * 4);
  for (let j = 0; j < height * size; j++) for (let i = 0; i < width * size; i++) {
    const colour = shade(appearance, origin[0] + (i + 0.5) / size, origin[1] + (j + 0.5) / size, distance, 0.5 / size);
    const at = (j * width * size + i) * 4;
    pixels[at] = Math.round(colour[0] * 255); pixels[at + 1] = Math.round(colour[1] * 255); pixels[at + 2] = Math.round(colour[2] * 255); pixels[at + 3] = 255;
  }
  return { width: width * size, height: height * size, pixels };
}

/** Tiles laid out by `rows` (each cell's tile looked up by its code): what a game's tile map draws. */
export function assembleFieldPathTiles(tiles: ReadonlyMap<string, Rgba8Image>, rows: string[][]): Rgba8Image {
  const first = tiles.values().next().value as Rgba8Image | undefined;
  if (!first) throw new Error("no tiles to assemble");
  const size = first.width, height = rows.length, width = rows[0]!.length, pixels = Buffer.alloc(width * size * height * size * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const tile = tiles.get(rows[y]![x]!);
    if (!tile) throw new Error(`the layout needs path.${rows[y]![x]}, which is not selected`);
    if (tile.width !== size || tile.height !== size) throw new Error("tiles of different sizes do not assemble");
    for (let j = 0; j < size; j++) pixels.set(tile.pixels.subarray(j * size * 4, (j + 1) * size * 4), ((y * size + j) * width * size + x * size) * 4);
  }
  return { width: width * size, height: height * size, pixels };
}

// ---------------------------------------------------------------------------------------------------- operations

const image = (id: string, extra: object = {}) => ({ id, assetKinds: ["image"], mediaTypes: [RGBA8_IMAGE_MEDIA_TYPE], ...extra });
const colour = { type: "string", pattern: "^#[0-9a-f]{6}$" };
const operation = (component: string, label: string, description: string, inputs: object[], parameterSchema: object): AssetOperationDescriptor =>
  createAssetOperationDescriptor({
    schemaVersion: 1, id: `recipe.field-path.${component}`, version: "1", category: "recipe.field-path", label, description, inputs, outputs: [image("output")],
    parameterSchema: { type: "object", additionalProperties: false, ...parameterSchema },
  });
const appearanceSchema = {
  type: "object", additionalProperties: false, required: ["id", "size", "width", "edge", "wobble", "ruts", "rows", "direction", "light", "palette", "seeds"],
  properties: {
    id: { type: "string" }, size: { type: "integer", minimum: 16, maximum: 128 }, width: { type: "number" }, edge: { type: "number" }, wobble: { type: "number" },
    ruts: { type: "number", minimum: 0, maximum: 1 }, rows: { type: "integer", minimum: 0, maximum: 8 }, direction: { enum: ["north-south", "east-west"] },
    light: { enum: Object.keys(LIGHT) }, palette: { type: "object", additionalProperties: false, required: ["field", "furrow", "path", "rut"], properties: { field: colour, furrow: colour, path: colour, rut: colour } },
    seeds: { type: "object", additionalProperties: false, required: ["ground", "edge"], properties: { ground: { type: "integer" }, edge: { type: "integer" } } },
  },
};

/**
 * The family's operations: typed RGBA8 ports and JSON-Schema parameters, so workflow-editor offers them as nodes and
 * connects only what fits; the atlas is the existing `image.sprite-atlas@1`.
 */
export const FIELD_PATH_OPERATIONS = {
  tile: operation("tile", "Field path: one tile", "One piece of the field-path family at the shared appearance: opaque RGBA8 with its connection in the ref's metadata.", [], {
    required: ["appearance", "code", "turn"], properties: { appearance: appearanceSchema, code: { type: "string", pattern: CODE.source }, turn: { type: "number", minimum: 0, maximum: 0.45 } },
  }),
  composition: operation("composition", "Field path: preview layout", "Selected tiles laid out by a preview's rows: what a game's tile map draws.",
    [image("tiles", { cardinality: { min: 1, max: 16 } })], {
      required: ["rows"], properties: { rows: { type: "array", minItems: 1, maxItems: 256, items: { type: "array", minItems: 1, maxItems: 256, items: { type: "string", pattern: CODE.source } } } },
    }),
} as const satisfies Record<string, AssetOperationDescriptor>;

let codeHash: Promise<string> | undefined;
const moduleHash = () => (codeHash ??= readFile(new URL(import.meta.url)).then((bytes) => sha256Bytes(bytes)));
const implementation = async (extra: Record<string, string> = {}) => ({ id: "asset-tooling.field-path", version: "1", code: await moduleHash(), ...extra }) as never;

/** The registrations of the family's two operations and the atlas, for buildComponents or a workflow. */
export async function fieldPathRegistrations(): Promise<Record<"tile" | "composition" | "atlas", AssetOperationRunRegistration>> {
  return {
    tile: {
      descriptor: FIELD_PATH_OPERATIONS.tile, implementation: await implementation(),
      async execute(root, invocation) {
        const args = invocation.parameters as unknown as FieldPathTileArguments;
        const pixels = fieldPathTilePixels(args);
        const stored = await storeAssetObject(root, {
          bytes: encodeRgba8Image(pixels), kind: "image", mediaType: RGBA8_IMAGE_MEDIA_TYPE,
          metadata: {
            width: pixels.width, height: pixels.height, pixelFormat: "rgba8", colorSpace: "srgb", alphaMode: "straight", sampling: "color", channelColorSpace: "srgb",
            generator: "recipe.field-path.tile@1", connection: fieldPathConnection(args.appearance, args.code) as never,
          },
        });
        return normalizeAssetOperationResult(FIELD_PATH_OPERATIONS.tile, { outputs: { output: stored.asset }, observations: { piece: `path.${args.code}`, pixels: pixels.width * pixels.height } });
      },
    },
    composition: {
      descriptor: FIELD_PATH_OPERATIONS.composition, implementation: await implementation(),
      async execute(root, invocation) {
        const rows = (invocation.parameters as { rows: string[][] }).rows;
        const evaluation = evaluateFieldPathLayout(rows);
        if (evaluation.mismatches.length) throw new Error(`field-path layout has mismatched neighbouring ports: ${canonicalJson(evaluation.mismatches)}`);
        const tiles = new Map<string, Rgba8Image>();
        for (const [code, ref] of indexFieldPathTiles([invocation.inputs.tiles].flat())) {
          const pixels = parseRgba8Image(await resolveAssetObject(root, ref));
          const [width, height] = readFieldPathConnection(ref).dimensions.pixels;
          if (pixels.width !== width || pixels.height !== height) throw new Error(`path.${code}: image dimensions do not match its connection`);
          tiles.set(code, pixels);
        }
        const assembled = assembleFieldPathTiles(tiles, rows);
        const stored = await storeAssetObject(root, {
          bytes: encodeRgba8Image(assembled), kind: "image", mediaType: RGBA8_IMAGE_MEDIA_TYPE,
          metadata: { width: assembled.width, height: assembled.height, pixelFormat: "rgba8", colorSpace: "srgb", alphaMode: "straight", generator: "recipe.field-path.composition@1" },
        });
        return normalizeAssetOperationResult(FIELD_PATH_OPERATIONS.composition, { outputs: { output: stored.asset }, observations: { cells: rows.length * rows[0]!.length, evaluation: evaluation as never } });
      },
    },
    atlas: { descriptor: SPRITE_ATLAS_OPERATION, implementation: { id: "builtin.image.sprite-atlas", version: "1" } as never, execute: (root, invocation) => executeSpriteAtlasOperation(root, invocation) },
  };
}

/** The atlas's parameters: the selected tiles in code order, `columns` wide, padded and extruded, pivots top-left. */
export function fieldPathAtlasParameters(size: number, codes: readonly string[], { columns = 4, padding = 2, extrusion = 1 } = {}) {
  const cell = size + 2 * (padding + extrusion);
  return {
    width: Math.min(columns, codes.length) * cell, maxHeight: Math.ceil(codes.length / columns) * cell, padding, extrusion, trim: false,
    sprites: codes.map((code) => ({ id: `path.${code}`, pivot: { x: 0, y: 0 } })),
  };
}

/**
 * The component stages of one variant, in dependency order: `tile.<code>` for each selected piece (all sixteen by
 * default), the `atlas` of them, and `preview.<name>` for each preview layout over the tiles it uses. A tile reads the
 * shared appearance (and an end its turning circle) and nothing about where it is used, so a selection, an order or an
 * atlas packing never changes it.
 */
export async function fieldPathStages(manifest: FieldPathManifest, request: FieldPathRequest & { select?: string[]; columns?: number; order?: "codes" | "reversed" } = {}): Promise<ComponentStage[]> {
  const resolved = resolveFieldPath(manifest, request);
  const r = await fieldPathRegistrations();
  const select = [...new Set((request.select ?? FIELD_PATH_CODES).map(checkCode))].sort();
  const ordered = request.order === "reversed" ? [...select].reverse() : select;
  const previews = Object.entries(manifest.previews);
  for (const [name, preview] of previews) for (const code of preview.rows.flat()) if (!select.includes(code)) throw new Error(`preview ${name} needs path.${code}, which is not selected`);
  return [
    ...ordered.map((code): ComponentStage => ({ id: `tile.${code}`, registration: r.tile, parameters: fieldPathTileArguments(resolved, code) as unknown as CanonicalJsonObject })),
    { id: "atlas", registration: r.atlas, parameters: fieldPathAtlasParameters(resolved.params.size as number, select, { columns: request.columns ?? 4 }) as unknown as CanonicalJsonObject,
      inputs: { sprites: select.map((code) => `tile.${code}`) }, output: "manifest" },
    ...previews.map(([name, preview]): ComponentStage => ({
      id: `preview.${name}`, registration: r.composition, parameters: { rows: preview.rows } as unknown as CanonicalJsonObject,
      inputs: { tiles: [...new Set(preview.rows.flat())].sort().map((code) => `tile.${code}`) },
    })),
  ];
}

export async function readFieldPathManifest(root = path.resolve(new URL("..", import.meta.url).pathname)) {
  return validateFieldPathManifest(JSON.parse(await readFile(path.join(root, FIELD_PATH_MANIFEST), "utf8")));
}

/** Build one variant's components under `root`, reusing unchanged ones. */
export async function buildFieldPath(root: string, manifest: FieldPathManifest, request: Parameters<typeof fieldPathStages>[1] = {}, options?: ComponentBuildOptions) {
  return buildComponents(root, FIELD_PATH_FAMILY, await fieldPathStages(manifest, request), options);
}
