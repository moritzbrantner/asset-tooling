// Procedural material textures (#860): seeded, parameterised generators for the material families the games use
// (woven cloth, leather, metal, wood, stone, ground, roof shingles or slates and paper), as tileable base colour, normal, roughness, metallic and height.
// Contract: docs/procedural-materials.md.
//
// The module is pure: no Node or DOM imports, so the headless build (scripts/build-procedural-material.ts) and the
// playground page (src/browser/material-playground.ts) run the same code. Every kernel uses only IEEE arithmetic,
// Math.floor/round/sqrt/abs/min/max and Math.imul, whose results are exact across JavaScript engines; periodic waves use
// the polynomial `cosTurn` instead of Math.cos. The one transcendental step, the sRGB transfer of the garment neutral
// shading, goes through tables rounded to 1e-9, so a preset gives the same bytes in Bun and in the browser.
//
// Hashing (#952, version 2): every random decision is rust-kernels' hash-kernels v1 (src/hash-kernels.ts). A preset's
// seed and family derive its root stream with `deriveKey`; lattice values are `pcg3d` of (x, y, stream), read from
// the top bits (`unitF32`, `topBits`), never with `%` or a low-bit mask.

import { deriveKey, pcg3dInto, unitF32 } from "./hash-kernels.ts";
import { normalFromHeight } from "./normal-from-height.ts";

export const PROCEDURAL_MATERIALS_GENERATOR = "asset-tooling/procedural-materials";
/** Bump when any kernel's output for an unchanged preset changes. 2: hash-kernels v1 hashing and the moss and snow ground kinds (#952). */
export const PROCEDURAL_MATERIALS_VERSION = 2;
export const PROCEDURAL_MATERIAL_PRESET_SCHEMA = "procedural-material-preset-v1";
export const MATERIAL_SIZES = [128, 256, 512, 1024, 2048] as const;
export type MaterialSize = (typeof MATERIAL_SIZES)[number];

export type MaterialFamily = "cloth" | "leather" | "metal" | "wood" | "stone" | "ground" | "roof" | "paper";
export const MATERIAL_FAMILIES: readonly MaterialFamily[] = ["cloth", "leather", "metal", "wood", "stone", "ground", "roof", "paper"];
export type ParamValue = number | string;

interface ParamBase { key: string; label: string; help: string; /** Only these values of the family's `pattern` parameter use it. */ only?: readonly string[] }
export type ParamSpec =
  | (ParamBase & { kind: "number"; min: number; max: number; step: number; default: number })
  | (ParamBase & { kind: "choice"; options: readonly string[]; default: string })
  | (ParamBase & { kind: "colour"; default: string });

export interface FamilySpec {
  id: MaterialFamily;
  label: string;
  description: string;
  /** Who would consume a released layer: the garment library's texture arrays, terrain layers, scenery kits or 2D interface art. */
  consumer: "garment" | "terrain" | "scenery" | "interface";
  /** The garment library family whose array a layer would join; its base colour then ships as neutral shading. */
  garmentFamily?: "cloth" | "leather" | "metal";
  /** The choice parameter that selects a sub-pattern, if any; other parameters may apply only to some of its values. */
  pattern?: string;
  defaultSize: MaterialSize;
  defaultMetresPerTile: number;
  params: readonly ParamSpec[];
}

const n = (key: string, label: string, min: number, max: number, step: number, value: number, help: string, only?: readonly string[]): ParamSpec =>
  ({ key, label, kind: "number", min, max, step, default: value, help, ...(only ? { only } : {}) });
const c = (key: string, label: string, value: string, help: string, only?: readonly string[]): ParamSpec =>
  ({ key, label, kind: "colour", default: value, help, ...(only ? { only } : {}) });
const choice = (key: string, label: string, options: readonly string[], value: string, help: string): ParamSpec =>
  ({ key, label, kind: "choice", options, default: value, help });
const normalStrength = (value: number) => n("normalStrength", "Normal strength", 0, 8, .05, value, "How strongly the height field tilts the normal map.");

export const MATERIAL_FAMILY_SPECS: Readonly<Record<MaterialFamily, FamilySpec>> = {
  cloth: {
    id: "cloth", label: "Woven cloth", consumer: "garment", garmentFamily: "cloth", pattern: "weave", defaultSize: 512, defaultMetresPerTile: .7,
    description: "Warp and weft yarns over and under each other: plain weave (linen), 2/2 twill (wool) or basket weave, with slubs, fuzz, wear and stains.",
    params: [
      choice("weave", "Weave", ["plain", "twill", "basket"], "twill", "Plain (tabby) for linen, 2/2 twill for wool, 2×2 basket."),
      n("threads", "Threads per tile", 24, 256, 4, 96, "Yarns per tile each way; a multiple of 4 so every weave repeats exactly."),
      n("yarn", "Yarn width", .5, 1, .01, .86, "Yarn width over the thread spacing; lower shows gaps between yarns."),
      n("twist", "Ply twist", 0, 1, .01, .4, "Diagonal ply lines along each yarn."),
      n("slub", "Slub", 0, 1, .01, .2, "Thick and thin places along the yarn, typical of linen."),
      n("heather", "Yarn tone spread", 0, 1, .01, .3, "Tone difference from yarn to yarn."),
      n("fuzz", "Fuzz", 0, 1, .01, .3, "Loose fibres softening the weave, typical of wool."),
      n("wear", "Wear", 0, 1, .01, 0, "Faded, flattened patches."),
      n("stains", "Stains", 0, 1, .01, 0, "Darker, warmer blotches."),
      c("colour", "Colour", "#cfc8b8", "Base colour (sRGB). Garment layers ship neutral shading; the game tints it from the palette."),
      n("roughness", "Roughness", .5, 1, .01, .9, "Mean roughness."),
      normalStrength(.35),
    ],
  },
  leather: {
    id: "leather", label: "Leather", consumer: "garment", garmentFamily: "leather", defaultSize: 512, defaultMetresPerTile: .5,
    description: "Pebbled grain cells, creases, pores, mottling, burnished wear and scratches.",
    params: [
      n("grain", "Grain cells per tile", 20, 400, 1, 140, "Pebble cells across the tile."),
      n("grainDepth", "Grain depth", 0, 1, .01, .5, "How raised the pebbles are."),
      n("creases", "Creases", 0, 1, .01, .35, "Depth of the fold creases."),
      n("creaseScale", "Crease scale", 1, 16, 1, 4, "Crease features per tile."),
      n("pores", "Pores", 0, 1, .01, .3, "Small pits between and in the cells."),
      n("mottle", "Mottle", 0, 1, .01, .35, "Uneven dye take-up."),
      n("wear", "Burnished wear", 0, 1, .01, .2, "Lighter, smoother rubbed high spots."),
      n("scratches", "Scratches", 0, 1, .01, .2, "Fine light scratches."),
      c("colour", "Colour", "#7a4a2a", "Base colour (sRGB); garment layers ship neutral shading."),
      n("roughness", "Roughness", .3, .95, .01, .62, "Mean roughness."),
      normalStrength(1),
    ],
  },
  metal: {
    id: "metal", label: "Metal", consumer: "garment", garmentFamily: "metal", pattern: "finish", defaultSize: 512, defaultMetresPerTile: .3,
    description: "Brushed, hammered or cast metal, with scratches and rust that turns the surface dielectric.",
    params: [
      choice("finish", "Finish", ["brushed", "hammered", "cast"], "brushed", "Brushed plate, hammered dents or a cast, pitted surface."),
      n("brushing", "Brushing", 0, 1, .01, .6, "Strength of the brushed streaks (run along the tile's u axis)."),
      n("dents", "Dents", 0, 1, .01, .3, "Depth of the hammer dents (hammered finish).", ["hammered"]),
      n("dentCells", "Dents per tile", 2, 48, 1, 10, "Hammer blows across the tile.", ["hammered"]),
      n("pitting", "Pitting", 0, 1, .01, .4, "Casting pits and lumps (cast finish).", ["cast"]),
      n("scratches", "Scratches", 0, 1, .01, .3, "Fine bright scratches."),
      n("rust", "Rust", 0, 1, .01, 0, "Rust coverage; rusted areas are rough and not metallic."),
      n("rustScale", "Rust scale", 1, 16, 1, 4, "Rust patches per tile."),
      c("colour", "Colour", "#b9bcc1", "Metal colour (sRGB); garment layers ship neutral shading."),
      n("roughness", "Roughness", .05, .8, .01, .3, "Mean roughness of the bare metal."),
      normalStrength(1.5),
    ],
  },
  wood: {
    id: "wood", label: "Wood", consumer: "scenery", pattern: "pattern", defaultSize: 512, defaultMetresPerTile: 2,
    description: "Boarded planks with end joints, continuous grain or furrowed bark, with growth rings, knots, weathering and moss.",
    params: [
      choice("pattern", "Pattern", ["planks", "grain", "bark"], "planks", "Planks with gaps, a continuous grain, or bark."),
      n("planks", "Boards per tile", 1, 16, 1, 4, "Board rows across the tile.", ["planks"]),
      n("boardsPerRow", "Joints per row", 0, 4, 1, 1, "Board ends along each row per tile; 0 runs every board the whole tile, as crate slats.", ["planks"]),
      n("gap", "Gap", 0, 1, .01, .4, "Width of the gaps between boards.", ["planks"]),
      n("rings", "Rings per board", 1, 40, 1, 8, "Growth rings across a board.", ["planks", "grain"]),
      n("grainWarp", "Grain warp", 0, 1, .01, .5, "How much the rings wander."),
      n("knots", "Knots", 0, 1, .01, .3, "Number of knots.", ["planks", "grain"]),
      n("furrows", "Furrows per tile", 3, 24, 1, 8, "Bark ridges across the tile.", ["bark"]),
      n("weathering", "Weathering", 0, 1, .01, .1, "Silver-grey bleaching and raised grain."),
      n("moss", "Moss", 0, 1, .01, 0, "Moss in the bark furrows.", ["bark"]),
      c("colour", "Colour", "#8a5a34", "Wood colour (sRGB)."),
      n("contrast", "Ring contrast", 0, 1, .01, .5, "Darkness of the latewood (or furrows)."),
      n("roughness", "Roughness", .3, 1, .01, .75, "Mean roughness."),
      normalStrength(1),
    ],
  },
  stone: {
    id: "stone", label: "Stone", consumer: "scenery", pattern: "pattern", defaultSize: 512, defaultMetresPerTile: 2,
    description: "Cobbles set in earth, rough rock with cracks, or layered slate.",
    params: [
      choice("pattern", "Pattern", ["cobble", "rock", "slate"], "cobble", "Cobbles, rough rock or slate."),
      n("cells", "Stones per tile", 2, 32, 1, 8, "Cobbles (or crack cells) across the tile."),
      n("gap", "Gap", 0, 1, .01, .35, "Width of the earth between cobbles.", ["cobble"]),
      n("rounding", "Rounding", 0, 1, .01, .6, "How domed the cobbles are.", ["cobble"]),
      n("cracks", "Cracks", 0, 1, .01, .3, "Crack depth and width."),
      n("layers", "Layers per tile", 2, 48, 1, 12, "Slate beds across the tile.", ["slate"]),
      n("variation", "Tone variation", 0, 1, .01, .4, "Tone difference between stones, beds or patches."),
      n("moss", "Moss", 0, 1, .01, 0, "Moss and lichen in the low places."),
      c("colour", "Colour", "#8d8a83", "Stone colour (sRGB)."),
      c("gapColour", "Gap colour", "#4b4136", "Earth between cobbles (sRGB).", ["cobble"]),
      n("roughness", "Roughness", .4, 1, .01, .85, "Mean roughness."),
      normalStrength(1.2),
    ],
  },
  ground: {
    id: "ground", label: "Ground", consumer: "terrain", pattern: "kind", defaultSize: 512, defaultMetresPerTile: 2,
    description: "Dirt, grass over soil, gravel, rippled sand, moss cushions, snow or tilled soil in ploughed rows, with pebbles and moisture.",
    params: [
      choice("kind", "Kind", ["dirt", "grass", "gravel", "sand", "moss", "snow", "tilled"], "grass", "Dirt, grass, gravel, sand, moss, snow or tilled soil."),
      n("cover", "Cover", 0, 1, .01, .8, "Grass or moss coverage, or gravel density.", ["grass", "gravel", "moss"]),
      n("blades", "Blade cells per tile", 16, 256, 1, 48, "Grass blade density.", ["grass"]),
      n("bladeLength", "Blade length", .2, 1, .01, .55, "Blade length in blade cells.", ["grass"]),
      n("lean", "Lean", 0, 1, .01, .4, "How much the blades lean one way.", ["grass"]),
      n("patches", "Patchiness", 0, 1, .01, .5, "Thinner, drier patches across the tile.", ["grass", "moss"]),
      n("dryness", "Dryness", 0, 1, .01, .2, "Straw-coloured dry blades, or browned moss.", ["grass", "moss"]),
      n("pebbles", "Pebbles", 0, 1, .01, .3, "Pebbles in the soil.", ["dirt", "grass", "sand", "tilled"]),
      n("pebbleCells", "Pebble cells per tile", 4, 64, 1, 24, "Pebble (or gravel stone) density.", ["dirt", "grass", "gravel", "sand", "tilled"]),
      n("clumps", "Cushions per tile", 4, 64, 1, 16, "Moss cushions across the tile; dark crevices run between them.", ["moss"]),
      n("ripples", "Ripples or furrows", 0, 1, .01, 0, "Wind ripples (sand) or the depth of the furrows (tilled).", ["sand", "tilled"]),
      n("rippleCount", "Ripples or furrows per tile", 1, 32, 1, 10, "Ripple crests, or ploughed ridges, across the tile.", ["sand", "tilled"]),
      n("moisture", "Moisture", 0, 1, .01, .2, "Darker, smoother wet ground."),
      c("colour", "Soil colour", "#6a5238", "Soil, sand or snow colour (sRGB)."),
      c("plantColour", "Plant colour", "#5d7a35", "Grass or moss colour (sRGB).", ["grass", "moss"]),
      n("roughness", "Roughness", .5, 1, .01, .9, "Mean roughness."),
      normalStrength(.8),
    ],
  },
  roof: {
    id: "roof", label: "Roof", consumer: "scenery", pattern: "pattern", defaultSize: 512, defaultMetresPerTile: 1,
    description: "Courses of overlapping shingles or slates in staggered widths, thickest at each unit's lower edge, with per-unit ids for wear.",
    params: [
      choice("pattern", "Pattern", ["shingle", "slate"], "shingle", "Split wooden shingles (grain down the slope) or slates (fine cleavage)."),
      n("courses", "Courses per tile", 1, 16, 1, 4, "Courses down the tile; each course is one row of units, its top edge towards the ridge (the top of the image)."),
      n("widthMin", "Narrowest unit", .05, .5, .01, .11, "Narrowest unit, in tiles; each course is filled exactly with units between this and the widest."),
      n("widthMax", "Widest unit", .05, .5, .01, .22, "Widest unit, in tiles."),
      n("gap", "Joint", 0, .05, .001, .012, "Falloff of the joints between units, in tiles."),
      n("taper", "Taper", 0, 1, .01, .65, "How much thicker (and lighter) a unit is at its lower edge than under the course above."),
      n("grain", "Grain", 0, 1, .01, .15, "Wood grain down the slope (shingle) or cleavage texture (slate)."),
      n("variation", "Tone variation", 0, 1, .01, .32, "Tone difference from unit to unit."),
      n("tint", "Hue variation", 0, 1, .01, 0, "Warm and cool shifts from unit to unit."),
      n("chips", "Chipped edges", 0, 1, .01, 0, "Ragged, chipped lower edges and corners."),
      n("curl", "Curl", 0, 1, .01, 0, "Units cupping up at their edges towards the lower end."),
      n("moss", "Moss", 0, 1, .01, 0, "Moss in the joints and along the lower edges; the wear mask's B channel is where it starts."),
      n("grime", "Grime", 0, 1, .01, 0, "Darkening by the wear mask's grime (G channel) at this wear."),
      n("missing", "Missing units", 0, 1, .01, 0, "Wear at which units go missing: up to 7 % of them, a dark recess, in the wear mask's id order."),
      c("colour", "Colour", "#806b59", "Base colour (sRGB)."),
      n("roughness", "Roughness", .4, 1, .01, .8, "Roughness of a unit's face; joints are rougher."),
      normalStrength(1),
    ],
  },
  paper: {
    id: "paper", label: "Paper", consumer: "interface", defaultSize: 256, defaultMetresPerTile: .3,
    description: "A sheet of paper: fine pulp grain, cloudy thickness and long fibres laid along the sheet (#955).",
    params: [
      n("grainCells", "Grain cells per tile", 4, 256, 1, 96, "Pulp grain density."),
      n("grain", "Grain", 0, 1, .01, .4, "Strength of the fine pulp grain."),
      n("fibres", "Fibres", 0, 1, .01, .2, "Long fibres laid along the tile's u axis."),
      n("fibreCount", "Fibres per tile", 8, 256, 1, 64, "Fibre density across the tile."),
      n("mottle", "Mottle", 0, 1, .01, .3, "Cloudy, uneven sheet thickness."),
      n("mottleScale", "Mottle per tile", 1, 32, 1, 4, "Cloud patches across the tile."),
      c("colour", "Colour", "#ede8dd", "Paper colour (sRGB)."),
      n("roughness", "Roughness", .5, 1, .01, .92, "Mean roughness."),
      normalStrength(.3),
    ],
  },
};

/** A parameter preset: everything the headless build needs to reproduce a material. */
export interface MaterialPreset {
  schema: typeof PROCEDURAL_MATERIAL_PRESET_SCHEMA;
  id: string;
  label: string;
  family: MaterialFamily;
  /** Unsigned 32-bit seed. */
  seed: number;
  size: MaterialSize;
  /** One repeat covers this many metres (garments: of `TEXCOORD_0`; ground and scenery: of the surface). */
  metresPerTile: number;
  /**
   * Quarter turns of the pattern (#955), present only when not 0, so a preset without one keeps its identity. Turn 1
   * samples the pattern at (v, 1 − u): rows along the tile's u axis become columns along v.
   */
  turn?: MaterialTurn;
  params: Record<string, ParamValue>;
}
export type MaterialTurn = 1 | 2 | 3;

export class MaterialPresetError extends Error {
  constructor(message: string, readonly field?: string) { super(message); }
}

const PRESET_KEYS = ["schema", "id", "label", "family", "seed", "size", "metresPerTile", "turn", "params"];

/** The parameter applies to this preset's pattern (always, for a family without patterns). */
export function paramApplies(spec: FamilySpec, param: ParamSpec, params: Record<string, ParamValue>): boolean {
  return !param.only || !spec.pattern || param.only.includes(String(params[spec.pattern]));
}

/** A preset with every parameter filled from its family's defaults, without validation. */
export function defaultMaterialPreset(family: MaterialFamily, id = `${family}.custom`): MaterialPreset {
  const spec = MATERIAL_FAMILY_SPECS[family];
  return {
    schema: PROCEDURAL_MATERIAL_PRESET_SCHEMA, id, label: spec.label, family, seed: 1, size: spec.defaultSize,
    metresPerTile: spec.defaultMetresPerTile, params: Object.fromEntries(spec.params.map((p) => [p.key, p.default])),
  };
}

/**
 * Validates a preset and fills omitted parameters from the family defaults. Unknown fields and parameters fail;
 * values are never clamped or snapped.
 */
export function normalizeMaterialPreset(raw: unknown): MaterialPreset {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new MaterialPresetError("a preset is a JSON object");
  const value = raw as Record<string, unknown>;
  for (const key of Object.keys(value)) if (!PRESET_KEYS.includes(key)) throw new MaterialPresetError(`unknown preset field ${key}`, key);
  if (value.schema !== PROCEDURAL_MATERIAL_PRESET_SCHEMA) throw new MaterialPresetError(`schema must be ${PROCEDURAL_MATERIAL_PRESET_SCHEMA}`, "schema");
  if (typeof value.id !== "string" || !/^[a-z0-9][a-z0-9.-]{0,63}$/.test(value.id)) throw new MaterialPresetError("id is a lowercase token of letters, digits, dots and dashes", "id");
  const label = value.label ?? value.id;
  if (typeof label !== "string" || label.length > 120) throw new MaterialPresetError("label is a string of at most 120 characters", "label");
  if (typeof value.family !== "string" || !(MATERIAL_FAMILIES as readonly string[]).includes(value.family)) throw new MaterialPresetError(`family is one of ${MATERIAL_FAMILIES.join(", ")}`, "family");
  const family = value.family as MaterialFamily;
  const spec = MATERIAL_FAMILY_SPECS[family];
  const seed = value.seed;
  if (typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new MaterialPresetError("seed is an integer 0–4294967295", "seed");
  const size = value.size ?? spec.defaultSize;
  if (typeof size !== "number" || !(MATERIAL_SIZES as readonly number[]).includes(size)) throw new MaterialPresetError(`size is one of ${MATERIAL_SIZES.join(", ")}`, "size");
  const metresPerTile = value.metresPerTile ?? spec.defaultMetresPerTile;
  if (typeof metresPerTile !== "number" || !Number.isFinite(metresPerTile) || metresPerTile < .01 || metresPerTile > 64) throw new MaterialPresetError("metresPerTile is 0.01–64", "metresPerTile");
  const turn = value.turn ?? 0;
  if (typeof turn !== "number" || !Number.isInteger(turn) || turn < 0 || turn > 3) throw new MaterialPresetError("turn is a whole number of quarter turns, 0–3", "turn");
  const rawParams = value.params ?? {};
  if (typeof rawParams !== "object" || rawParams === null || Array.isArray(rawParams)) throw new MaterialPresetError("params is an object", "params");
  const given = rawParams as Record<string, unknown>;
  for (const key of Object.keys(given)) if (!spec.params.some((p) => p.key === key)) throw new MaterialPresetError(`${family} has no parameter ${key}`, key);
  const params: Record<string, ParamValue> = {};
  for (const p of spec.params) {
    const v = given[p.key] ?? p.default;
    if (p.kind === "number") {
      if (typeof v !== "number" || !Number.isFinite(v) || v < p.min || v > p.max) throw new MaterialPresetError(`${p.label} is ${p.min}–${p.max}`, p.key);
      if (p.step >= 1 && (!Number.isInteger(v) || (v - p.min) % p.step !== 0)) throw new MaterialPresetError(`${p.label} is a whole number in steps of ${p.step} from ${p.min}`, p.key);
    } else if (p.kind === "choice") {
      if (typeof v !== "string" || !p.options.includes(v)) throw new MaterialPresetError(`${p.label} is one of ${p.options.join(", ")}`, p.key);
    } else if (typeof v !== "string" || !/^#[0-9a-f]{6}$/.test(v)) {
      throw new MaterialPresetError(`${p.label} is a lowercase #rrggbb colour`, p.key);
    }
    params[p.key] = v as ParamValue;
  }
  if (family === "roof") {
    if ((params.widthMax as number) < (params.widthMin as number)) throw new MaterialPresetError("Widest unit is at least the narrowest", "widthMax");
    if (roofUnitBound(params) > ROOF_UNIT_IDS) throw new MaterialPresetError(`a roof tile holds at most ${ROOF_UNIT_IDS} units (courses × ⌈1 / narrowest unit⌉)`, "courses");
  }
  return { schema: PROCEDURAL_MATERIAL_PRESET_SCHEMA, id: value.id, label, family, seed, size: size as MaterialSize, metresPerTile, ...(turn ? { turn: turn as MaterialTurn } : {}), params };
}

/** Roof unit ids a wear mask holds, as the Outpost kit's `UNIT_IDS` (in its Blender recipe, outpost.py). */
export const ROOF_UNIT_IDS = 64;
/**
 * The roof wear mask's A channel: how far a pixel turns to the recess if its unit goes missing. Below `RECESS_STUB` it is
 * the broken piece that stays; from `RECESS_HOLE` it is the hole (flat, rough).
 */
export const RECESS_STUB = .3, RECESS_HOLE = .75;
/** The share of roof units missing at full wear, as the Outpost kit's `MISSING_SHARE`. */
export const ROOF_MISSING_SHARE = .07;
/** The most units a roof tile can hold: every course filled with its narrowest units. */
export const roofUnitBound = (params: Record<string, ParamValue>) => (params.courses as number) * Math.ceil(1 / (params.widthMin as number));

// --- deterministic maths -------------------------------------------------------------------------------------------

const TAU = 6.283185307179586;
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mod = (a: number, m: number) => ((a % m) + m) % m;
const fract = (x: number) => x - Math.floor(x);

/** cos(2π t) by a folded Taylor polynomial (|error| < 4e-6), exact across engines. */
export function cosTurn(t: number): number {
  let u = t - Math.floor(t);
  if (u > .5) u = 1 - u;
  let sign = 1;
  if (u > .25) { u = .5 - u; sign = -1; }
  const x2 = (TAU * u) * (TAU * u);
  return sign * (1 - x2 / 2 * (1 - x2 / 12 * (1 - x2 / 30 * (1 - x2 / 56 * (1 - x2 / 90)))));
}

/** The lanes of the last `cell` call: reused, so the hot loops don't allocate. Copy a lane before the next call. */
const CELL = new Uint32Array(3);
/** `pcg3d` of lattice point (x, y) in stream `s` (each as its u32 bits): three independent 32-bit lanes, in CELL. */
const cell = (x: number, y: number, s: number) => { pcg3dInto(CELL, x, y, s); return CELL; };
/** One 32-bit hash of a lattice point and a stream: lane 0 of its `pcg3d`. Read it from the top bits (`topBits`). */
export function cellBits(x: number, y: number, s: number): number { pcg3dInto(CELL, x, y, s); return CELL[0]!; }
/**
 * `n` bits of a hash, `from` bits below its top: `topBits(h, 0, n)` is `h >>> (32 - n)`. Fields of one hash are taken
 * from the top down, never with `%` or a low-bit mask (hash-kernels' pcg3d caveat).
 */
export const topBits = (h: number, from: number, n: number) => (h >>> (32 - from - n)) & (2 ** n - 1);
/** A uniform value in [0, 1) for a lattice point and a stream: the top 24 bits of lane 0. */
const rnd = (x: number, y: number, s: number) => unitF32(cellBits(x, y, s));
/**
 * The root stream of a preset's generator (#952): the low word of `deriveKey(seed, "asset-tooling/procedural-materials",
 * family)`, so two families with the same seed don't share a lattice, and streams `root + k` mix fully in pcg3d.
 */
export function materialStream(seed: number, family: MaterialFamily): number {
  return Number(deriveKey(BigInt(seed >>> 0), PROCEDURAL_MATERIALS_GENERATOR, family) & 0xffffffffn);
}

// Eight gradient directions with exact decimal components.
const GX = [1, -1, 0, 0, .7071067811865476, -.7071067811865476, .7071067811865476, -.7071067811865476];
const GY = [0, 0, 1, -1, .7071067811865476, .7071067811865476, -.7071067811865476, -.7071067811865476];
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Gradient noise in about -1..1, periodic with integer lattice periods `px`, `py`. */
export function gradientNoise(x: number, y: number, px: number, py: number, s: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const x0 = mod(ix, px), x1 = mod(ix + 1, px), y0 = mod(iy, py), y1 = mod(iy + 1, py);
  const g = (gx: number, gy: number, dx: number, dy: number) => { const h = cellBits(gx, gy, s) >>> 29; return GX[h]! * dx + GY[h]! * dy; };
  const u = fade(fx), v = fade(fy);
  const a = mix(g(x0, y0, fx, fy), g(x1, y0, fx - 1, fy), u);
  const b = mix(g(x0, y1, fx, fy - 1), g(x1, y1, fx - 1, fy - 1), u);
  return mix(a, b, v) * 1.4142135623730951;
}

/** Fractal noise over the tile (u, v in 0..1), base frequency `fx` × `fy` cycles per tile, doubling per octave. */
export function fbm(u: number, v: number, fx: number, fy: number, octaves: number, s: number, gain = .5): number {
  let sum = 0, amp = 1, norm = 0, ax = fx, ay = fy;
  for (let o = 0; o < octaves; o += 1) {
    sum += amp * gradientNoise(u * ax, v * ay, ax, ay, s + o * 1013);
    norm += amp; amp *= gain; ax *= 2; ay *= 2;
  }
  return sum / norm;
}
const fbm01 = (u: number, v: number, f: number, octaves: number, s: number) => clamp01(.5 + .5 * fbm(u, v, f, f, octaves, s));

/**
 * Nearest and second-nearest feature distances (in cell units), the nearest cell's hash and offset. `id` is a full
 * 32-bit hash of the cell (pcg3d's third lane); read its fields from the top down (`topBits`).
 */
export interface Worley { f1: number; f2: number; id: number; dx: number; dy: number }
const W: Worley = { f1: 0, f2: 0, id: 0, dx: 0, dy: 0 };
/** Periodic cellular noise over `nx` × `ny` cells per tile; the result object is reused between calls. */
export function worley(u: number, v: number, nx: number, ny: number, jitter: number, s: number): Worley {
  const x = u * nx, y = v * ny;
  const cx = Math.floor(x), cy = Math.floor(y);
  let f1 = 1e9, f2 = 1e9, id = 0, bx = 0, by = 0;
  for (let j = -1; j <= 1; j += 1) {
    for (let i = -1; i <= 1; i += 1) {
      const gx = mod(cx + i, nx), gy = mod(cy + j, ny);
      // One pcg3d per cell: the feature point's jitter from the top 16 bits of lanes 0 and 1, the cell's id from lane 2.
      const h = cell(gx, gy, s);
      const px = cx + i + .5 + jitter * ((h[0]! >>> 16) / 65536 - .5);
      const py = cy + j + .5 + jitter * ((h[1]! >>> 16) / 65536 - .5);
      const dx = px - x, dy = py - y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < f1) { f2 = f1; f1 = d; id = h[2]!; bx = dx; by = dy; } else if (d < f2) f2 = d;
    }
  }
  W.f1 = f1; W.f2 = f2; W.id = id; W.dx = bx; W.dy = by;
  return W;
}

/** Wrapped offset between two tile coordinates, in -0.5..0.5. */
const wrap = (d: number) => d - Math.round(d);

interface Segment { x: number; y: number; dx: number; dy: number; len2: number; width: number }
/** Random scratch segments over the tile, in tile units. */
function scratchSegments(count: number, s: number, minLen: number, maxLen: number, width: number): Segment[] {
  const out: Segment[] = [];
  for (let k = 0; k < count; k += 1) {
    const a = rnd(k, 1, s), len = mix(minLen, maxLen, rnd(k, 2, s));
    const dx = cosTurn(a) * len, dy = cosTurn(a - .25) * len;
    out.push({ x: rnd(k, 3, s), y: rnd(k, 4, s), dx, dy, len2: dx * dx + dy * dy, width: width * mix(.5, 1.2, rnd(k, 5, s)) });
  }
  return out;
}
/** 0..1 coverage of the nearest scratch at (u, v). */
function scratchAt(segments: readonly Segment[], u: number, v: number): number {
  let best = 0;
  for (const g of segments) {
    const px = wrap(u - g.x), py = wrap(v - g.y);
    const t = clamp01((px * g.dx + py * g.dy) / g.len2);
    const ex = px - t * g.dx, ey = py - t * g.dy;
    const d = Math.sqrt(ex * ex + ey * ey);
    if (d < g.width) { const k = (1 - d / g.width) * (1 - Math.abs(2 * t - 1) * .6); if (k > best) best = k; }
  }
  return best;
}

const hexRgb = (hex: string): [number, number, number] =>
  [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255];

// --- surfaces ------------------------------------------------------------------------------------------------------

/** Float fields filled by a family generator: sRGB colour, height, roughness and metallic, all 0..1. */
interface Fields {
  size: number; /** Sampling offset in texels (seam checks only). */ ox: number; oy: number; /** Quarter turns, 0–3. */ turn: number; r: Float32Array; g: Float32Array; b: Float32Array; h: Float32Array; rough: Float32Array; metal: Float32Array;
  /** Roof only: the wear mask's channels (unit id, grime, moss onset), 0..1. */
  mask?: { id: Float32Array; grime: Float32Array; moss: Float32Array; recess: Float32Array };
}
type Generator = (f: Fields, p: Record<string, ParamValue>, seed: number) => void;

const num = (p: Record<string, ParamValue>, key: string) => p[key] as number;
const str = (p: Record<string, ParamValue>, key: string) => p[key] as string;

function each(f: Fields, body: (i: number, u: number, v: number) => void) {
  const size = f.size, turn = f.turn;
  if (!turn) {
    for (let y = 0; y < size; y += 1) {
      const v = (y + f.oy + .5) / size;
      for (let x = 0; x < size; x += 1) body(y * size + x, (x + f.ox + .5) / size, v);
    }
    return;
  }
  // A turned preset samples the pattern at its texel's turned coordinates; every pattern is periodic over the tile, so
  // 1 − u is as good a coordinate as u.
  for (let y = 0; y < size; y += 1) {
    const b = (y + f.oy + .5) / size;
    for (let x = 0; x < size; x += 1) {
      const a = (x + f.ox + .5) / size, i = y * size + x;
      if (turn === 1) body(i, b, 1 - a); else if (turn === 2) body(i, 1 - a, 1 - b); else body(i, 1 - b, a);
    }
  }
}
function put(f: Fields, i: number, rgb: readonly [number, number, number], k: number, h: number, rough: number, metal: number) {
  f.r[i] = clamp01(rgb[0] * k); f.g[i] = clamp01(rgb[1] * k); f.b[i] = clamp01(rgb[2] * k);
  f.h[i] = clamp01(h); f.rough[i] = clamp01(rough); f.metal[i] = clamp01(metal);
}

const cloth: Generator = (f, p, seed) => {
  const N = num(p, "threads"), weave = str(p, "weave"), yarn = num(p, "yarn"), twist = num(p, "twist"), slub = num(p, "slub");
  const heather = num(p, "heather"), fuzz = num(p, "fuzz"), wear = num(p, "wear"), stains = num(p, "stains"), base = hexRgb(str(p, "colour"));
  const roughness = num(p, "roughness");
  const S = Math.max(4, N / 4);
  const warpOnTop = (i: number, j: number) =>
    weave === "plain" ? (i + j) % 2 === 0 : weave === "twill" ? mod(i - j, 4) < 2 : (Math.floor(i / 2) + Math.floor(j / 2)) % 2 === 0;
  const tone = new Float32Array(2 * N);
  for (let k = 0; k < 2 * N; k += 1) tone[k] = 1 + heather * .16 * (rnd(k, 0, seed + 3) * 2 - 1);
  const rgb: [number, number, number] = [0, 0, 0];
  each(f, (idx, u, v) => {
    const gx = u * N, gy = v * N, fx = gx - Math.floor(gx), fy = gy - Math.floor(gy), i = mod(Math.floor(gx), N), j = mod(Math.floor(gy), N);
    const top = warpOnTop(i, j);
    const ww = Math.min(1, yarn * (1 + slub * .55 * gradientNoise(i + .5, v * S, N, S, seed + 11)));
    const wf = Math.min(1, yarn * (1 + slub * .55 * gradientNoise(u * S, j + .5, S, N, seed + 12)));
    const dw = Math.abs(fx - .5) * 2 / ww, df = Math.abs(fy - .5) * 2 / wf;
    const pw = dw < 1 ? Math.sqrt(1 - dw * dw) : 0, pf = df < 1 ? Math.sqrt(1 - df * df) : 0;
    const arcW = 1 - .35 * (2 * fy - 1) * (2 * fy - 1), arcF = 1 - .35 * (2 * fx - 1) * (2 * fx - 1);
    const hw = pw > 0 ? (top ? .5 + .45 * pw * arcW : .15 + .3 * pw) : 0;
    const hf = pf > 0 ? (!top ? .5 + .45 * pf * arcF : .15 + .3 * pf) : 0;
    const warpWins = hw >= hf;
    let h = warpWins ? hw : hf;
    const ply = warpWins ? .5 + .5 * cosTurn(gy * 2 + fx * .8) : .5 + .5 * cosTurn(gx * 2 + fy * .8);
    h -= twist * .1 * (1 - ply) * (warpWins ? pw : pf);
    let t = h > 0 ? tone[warpWins ? i : N + j]! : 1;
    if (fuzz > 0) {
      const hair = fbm(u, v, N / 2, N / 2, 2, seed + 5);
      h = h * (1 - .35 * fuzz) + .35 * fuzz * (.45 + .3 * hair);
      t *= 1 + fuzz * .04 * hair;
    }
    let shade = (.62 + .38 * clamp01(h)) * t * (1 + .05 * fbm(u, v, 4, 4, 3, seed + 6));
    let rough = roughness + .06 * (.5 - h);
    rgb[0] = base[0]; rgb[1] = base[1]; rgb[2] = base[2];
    if (wear > 0) {
      const m = clamp01((fbm01(u, v, 3, 4, seed + 7) - (1 - wear * .75)) * 3);
      for (let k = 0; k < 3; k += 1) rgb[k as 0] = mix(rgb[k as 0], 1, .28 * m);
      h = mix(h, .3, .5 * m); rough += .05 * m;
    }
    if (stains > 0) {
      const m = clamp01((fbm01(u, v, 5, 4, seed + 8) - (1 - stains * .55)) * 4);
      shade *= 1 - .3 * m; rgb[1] *= 1 - .05 * m; rgb[2] *= 1 - .15 * m;
    }
    put(f, idx, rgb, shade, h, rough, 0);
  });
};

const leather: Generator = (f, p, seed) => {
  const G = num(p, "grain"), depth = num(p, "grainDepth"), creases = num(p, "creases"), C = num(p, "creaseScale"), pores = num(p, "pores");
  const mottle = num(p, "mottle"), wear = num(p, "wear"), roughness = num(p, "roughness"), base = hexRgb(str(p, "colour"));
  const scratches = scratchSegments(Math.round(num(p, "scratches") * 50), seed + 9, .02, .12, .0025);
  const rgb: [number, number, number] = [0, 0, 0];
  each(f, (idx, u, v) => {
    const w = worley(u, v, G, G, .9, seed);
    const pebble = smoothstep(0, .3, w.f2 - w.f1) * (.75 + .25 * (1 - w.f1));
    const wx = .25 * fbm(u, v, 2, 2, 2, seed + 2) / C, wy = .25 * fbm(u, v, 2, 2, 2, seed + 3) / C;
    // Creases are stretched across the tile (more cycles on v, so they run mostly along u) and broken into short runs by
    // a mask, so they read as fold wrinkles rather than closed contour loops.
    let line = 1 - Math.abs(gradientNoise((u + wx) * C, (v + wy) * 3 * C, C, 3 * C, seed + 4));
    let line2 = 1 - Math.abs(gradientNoise((u - wy) * 3 * C, (v + wx) * 2 * C, 3 * C, 2 * C, seed + 5));
    // Sharpened to thin crease lines (the 24th power of the ridge).
    line = line * line * line; line *= line; line *= line * line * line; line2 = line2 * line2 * line2; line2 *= line2; line2 *= line2 * line2 * line2;
    const crease = Math.max(line * smoothstep(.4, .65, fbm01(u, v, 2 * C, 2, seed + 10)), .6 * line2 * smoothstep(.45, .7, fbm01(u, v, 3 * C, 2, seed + 11)));
    let pore = 0;
    if (pores > 0) { const q = worley(u, v, 2 * G, 2 * G, .9, seed + 6); pore = q.id >>> 31 ? smoothstep(.22, .06, q.f1) : 0; }
    let h = .5 + depth * .6 * (pebble - .5) - creases * .35 * crease - pores * .18 * pore;
    const m = fbm(u, v, 3, 3, 4, seed + 7);
    let shade = (1 + mottle * .28 * m) * (.74 + .5 * (clamp01(h) - .3));
    let rough = roughness + .1 * (.5 - h) + .08 * creases * crease;
    rgb[0] = base[0]; rgb[1] = base[1]; rgb[2] = base[2];
    if (wear > 0) {
      const mask = clamp01((fbm01(u, v, 2, 4, seed + 8) - (1 - wear * .8)) * 2.5) * smoothstep(.45, .65, h);
      shade *= 1 + .3 * mask; rough -= .18 * mask;
    }
    const s = scratches.length ? scratchAt(scratches, u, v) : 0;
    if (s > 0) { shade *= 1 + .35 * s; h -= .06 * s; }
    put(f, idx, rgb, shade, h, rough, 0);
  });
};

const metal: Generator = (f, p, seed) => {
  const finish = str(p, "finish"), brushing = num(p, "brushing"), dents = num(p, "dents"), D = num(p, "dentCells"), pitting = num(p, "pitting");
  const rust = num(p, "rust"), R = num(p, "rustScale"), roughness = num(p, "roughness"), base = hexRgb(str(p, "colour"));
  const scratches = scratchSegments(Math.round(num(p, "scratches") * 70), seed + 9, .03, .25, .0018);
  const rustA: [number, number, number] = [.35, .17, .08], rustB: [number, number, number] = [.62, .32, .15];
  const rgb: [number, number, number] = [0, 0, 0];
  each(f, (idx, u, v) => {
    let h = .5, shade = 1;
    const streak = brushing > 0 ? .6 * fbm(u, v, 1, 384, 1, seed + 1) + .4 * fbm(u, v, 3, 96, 2, seed + 2) : 0;
    h += brushing * .07 * streak; shade *= 1 + brushing * .07 * streak;
    let rough = roughness + brushing * .06 * streak;
    if (finish === "hammered") {
      const w = worley(u, v, D, D, .85, seed + 3);
      h += dents * .6 * (w.f1 * w.f1 - .22);
      shade *= 1 + dents * .08 * (w.f1 - .4);
    } else if (finish === "cast") {
      const lump = fbm(u, v, 6, 6, 4, seed + 4);
      const q = worley(u, v, 40, 40, .9, seed + 5);
      const pit = unitF32(q.id) * 3 < 1 ? smoothstep(.25, .08, q.f1) : 0;
      h += pitting * (.12 * lump - .3 * pit); shade *= 1 + pitting * (.06 * lump - .25 * pit); rough += pitting * (.12 + .2 * pit);
    }
    shade *= 1 + .04 * fbm(u, v, 4, 4, 3, seed + 6);
    const s = scratches.length ? scratchAt(scratches, u, v) : 0;
    if (s > 0) { h -= .05 * s; shade *= 1 + .12 * s; rough -= .12 * s; }
    let metallic = 1;
    rgb[0] = base[0]; rgb[1] = base[1]; rgb[2] = base[2];
    if (rust > 0) {
      const r = fbm01(u, v, R, 5, seed + 7) + .25 * fbm(u, v, R * 8, R * 8, 2, seed + 8);
      const t = 1.08 - rust * .75;
      const m = smoothstep(t, t + .12, r);
      if (m > 0) {
        const grain = fbm01(u, v, R * 16, 2, seed + 10);
        for (let k = 0; k < 3; k += 1) rgb[k as 0] = mix(rgb[k as 0] * shade, mix(rustA[k]!, rustB[k]!, grain), m) / shade;
        h += m * (.1 + .12 * grain); rough = mix(rough, .92, m); metallic = 1 - m;
      }
    }
    put(f, idx, rgb, shade, h, rough, metallic);
  });
};

const wood: Generator = (f, p, seed) => {
  const pattern = str(p, "pattern"), P = pattern === "planks" ? num(p, "planks") : 1, B = pattern === "planks" ? num(p, "boardsPerRow") : 1;
  const gap = pattern === "planks" ? num(p, "gap") : 0, rings = num(p, "rings"), warp = num(p, "grainWarp"), weathering = num(p, "weathering");
  const contrast = num(p, "contrast"), roughness = num(p, "roughness"), base = hexRgb(str(p, "colour")), moss = num(p, "moss");
  const knotCount = pattern === "bark" ? 0 : Math.round(num(p, "knots") * 8);
  const knots = Array.from({ length: knotCount }, (_, k) => ({ x: rnd(k, 1, seed + 20), y: rnd(k, 2, seed + 20), r: mix(.012, .03, rnd(k, 3, seed + 20)) }));
  const rgb: [number, number, number] = [0, 0, 0];
  const mossRgb: [number, number, number] = [.3, .4, .16];
  each(f, (idx, u, v) => {
    let h: number, shade: number, rough = roughness;
    rgb[0] = base[0]; rgb[1] = base[1]; rgb[2] = base[2];
    if (pattern === "bark") {
      const F = num(p, "furrows");
      const wx = .5 * warp * fbm(u, v, 2, 3, 3, seed + 1) / F;
      const w = worley(u + wx, v, F, Math.max(1, Math.round(F / 4)), .9, seed + 2);
      const ridge = smoothstep(0, .45, w.f2 - w.f1);
      const fibre = fbm(u, v, F * 6, 3, 2, seed + 3);
      h = .12 + .7 * ridge + .08 * fibre + .06 * fbm(u, v, 8, 8, 3, seed + 4);
      shade = (1 - contrast * .6 * (1 - ridge)) * (1 + .1 * fibre) * (1 + .12 * (topBits(w.id, 0, 8) / 255 - .5));
      rough += .1 * (1 - ridge);
      if (moss > 0) {
        const m = clamp01(moss * 1.6 * (1 - ridge) * smoothstep(.35, .7, fbm01(u, v, 4, 4, seed + 5)));
        for (let k = 0; k < 3; k += 1) rgb[k as 0] = mix(rgb[k as 0], mossRgb[k]! / Math.max(shade, .2), m);
        h += .08 * m;
      }
    } else {
      const lv = fract(v * P), row = mod(Math.floor(v * P), P);
      // With no joints (B = 0) each row is one board the whole tile long; the noise below keeps one cycle per tile.
      const bu = B > 0 ? u * B + rnd(row, 1, seed + 6) : .5, col = B > 0 ? mod(Math.floor(bu), B) : 0, lu = fract(bu);
      const board = cellBits(row, col, seed + 7);
      let t = (lv + warp * .3 * fbm(u, v, 2, P * 2, 3, seed + 8 + topBits(board, 10, 4))) * rings + topBits(board, 0, 10) / 1024 * rings;
      for (const k of knots) {
        const dx = wrap(u - k.x) * .5, dy = wrap(v - k.y), d2 = dx * dx + dy * dy, r2 = k.r * k.r;
        t += 3 * r2 / (d2 + r2 * .25);
      }
      const ring = fract(t);
      const late = smoothstep(.55, .92, ring) * (1 - smoothstep(.96, 1, ring));
      const streak = fbm(u, v, 4 * Math.max(B, 1), 64 * P, 2, seed + 9);
      h = .6 - .1 * late + .05 * streak;
      shade = (1 - contrast * .38 * late) * (1 + .08 * streak) * (1 + .16 * (topBits(board, 14, 8) / 255 - .5));
      for (const k of knots) {
        const dx = wrap(u - k.x) * .5, dy = wrap(v - k.y), d = Math.sqrt(dx * dx + dy * dy);
        if (d < k.r * .6) { const m = 1 - d / (k.r * .6); shade *= 1 - .45 * m; h -= .08 * m; }
      }
      if (gap > 0) {
        // Distances to the board's edges in tile units, so a gap is as wide along a row as across it.
        const gw = gap * .02, e = B > 0 ? Math.min(Math.min(lv, 1 - lv) / P, Math.min(lu, 1 - lu) / B) : Math.min(lv, 1 - lv) / P;
        const bevel = smoothstep(gw * .4, gw, e);
        h *= .25 + .75 * bevel; shade *= .35 + .65 * bevel; rough += .1 * (1 - bevel);
      }
      rough += .05 * late;
    }
    if (weathering > 0) {
      const lum = .3 * rgb[0] + .59 * rgb[1] + .11 * rgb[2];
      rgb[0] = mix(rgb[0], lum * 1.15, weathering * .75); rgb[1] = mix(rgb[1], lum * 1.15, weathering * .75); rgb[2] = mix(rgb[2], lum * 1.2, weathering * .75);
      h += weathering * .08 * fbm(u, v, 3 * Math.max(B, 1), 96 * P, 2, seed + 10); rough += .15 * weathering;
    }
    put(f, idx, rgb, shade, h, rough, 0);
  });
};

const stone: Generator = (f, p, seed) => {
  const pattern = str(p, "pattern"), C = num(p, "cells"), gap = num(p, "gap"), rounding = num(p, "rounding"), cracks = num(p, "cracks");
  const L = num(p, "layers"), variation = num(p, "variation"), moss = num(p, "moss"), roughness = num(p, "roughness");
  const base = hexRgb(str(p, "colour")), gapRgb = hexRgb(str(p, "gapColour"));
  const mossRgb: [number, number, number] = [.27, .36, .13];
  const rgb: [number, number, number] = [0, 0, 0];
  each(f, (idx, u, v) => {
    let h: number, shade: number, rough = roughness, low: number;
    rgb[0] = base[0]; rgb[1] = base[1]; rgb[2] = base[2];
    if (pattern === "cobble") {
      const w = worley(u, v, C, C, .8, seed);
      const edge = w.f2 - w.f1, id = w.id, gw = .04 + gap * .3;
      const inside = smoothstep(gw, gw + .04 + rounding * .35, edge);
      const dome = 1 - (1 - inside) * (1 - inside);
      const tilt = (topBits(id, 0, 8) / 255 - .5) * .12;
      const surface = .06 * fbm(u, v, C * 4, C * 4, 3, seed + 1);
      const dirt = .1 + .08 * fbm(u, v, C * 3, C * 3, 2, seed + 2);
      const stoneH = .35 + .5 * dome + tilt + surface;
      const k = edge > gw ? smoothstep(gw, gw + .03, edge) : 0;
      h = mix(dirt, stoneH, k);
      const tone = 1 + variation * .4 * (topBits(id, 8, 8) / 255 - .5);
      shade = tone * (.75 + .3 * dome) * (1 + surface);
      for (let j = 0; j < 3; j += 1) rgb[j as 0] = mix(gapRgb[j]! * (.8 + .3 * fbm01(u, v, C * 2, 2, seed + 3)) / Math.max(shade, .2), rgb[j as 0] * (1 + variation * .12 * (topBits(id, 16 + 4 * j, 4) / 15 - .5)), k);
      rough = mix(.95, roughness, k);
      low = 1 - k;
    } else if (pattern === "rock") {
      const wu = .08 * fbm(u, v, 2, 2, 3, seed + 4), wv = .08 * fbm(u, v, 2, 2, 3, seed + 5);
      let ridged = 0, amp = 1, norm = 0;
      for (let o = 0, fq = 3; o < 5; o += 1, fq *= 2) { ridged += amp * (1 - Math.abs(gradientNoise((u + wu) * fq, (v + wv) * fq, fq, fq, seed + 6 + o))); norm += amp; amp *= .5; }
      ridged /= norm;
      h = .2 + .7 * ridged;
      shade = (.7 + .45 * ridged) * (1 + variation * .3 * fbm(u, v, 3, 3, 3, seed + 7));
      low = 1 - ridged;
    } else {
      const t = v * L + .7 * fbm(u, v, 2, 3, 3, seed + 8);
      const k = Math.floor(t), lt = t - k, bed = mod(k, L);
      const lip = smoothstep(0, .12, lt) * (1 - .35 * smoothstep(.85, 1, lt));
      h = (.35 + .25 * rnd(bed, 1, seed + 9) + .25 * lt) * lip + .05 * fbm(u, v, 12, 12, 3, seed + 10);
      shade = (1 + variation * .35 * (rnd(bed, 2, seed + 9) - .5)) * (.8 + .3 * lip) * (1 + .06 * fbm(u, v, 24, 6, 2, seed + 11));
      low = 1 - lip;
    }
    if (cracks > 0) {
      const w = pattern === "slate" ? worley(u, v, C, Math.max(1, Math.round(L / 2)), .9, seed + 12) : worley(u, v, pattern === "cobble" ? 3 * C : C, pattern === "cobble" ? 3 * C : C, .9, seed + 12);
      const crack = smoothstep(.02 + cracks * .05, 0, w.f2 - w.f1) * cracks;
      if (pattern !== "cobble" || low < .5) { h -= .3 * crack; shade *= 1 - .45 * crack; low = Math.max(low, crack); }
    }
    if (moss > 0) {
      const m = clamp01(moss * 1.8 * low * smoothstep(.4, .75, fbm01(u, v, 5, 4, seed + 13)));
      for (let k = 0; k < 3; k += 1) rgb[k as 0] = mix(rgb[k as 0], mossRgb[k]! / Math.max(shade, .2), m);
      rough = mix(rough, .95, m);
    }
    put(f, idx, rgb, shade, h, rough, 0);
  });
};

const ground: Generator = (f, p, seed) => {
  const kind = str(p, "kind"), cover = num(p, "cover"), G = num(p, "blades"), bladeLength = num(p, "bladeLength"), lean = num(p, "lean");
  const pebbles = kind === "gravel" || kind === "moss" || kind === "snow" ? 0 : num(p, "pebbles");
  const dryness = num(p, "dryness"), PC = num(p, "pebbleCells"), ripples = num(p, "ripples"), M = num(p, "clumps");
  const rippleCount = num(p, "rippleCount"), moisture = num(p, "moisture"), roughness = num(p, "roughness");
  const soil = hexRgb(str(p, "colour")), plant = hexRgb(str(p, "plantColour"));
  const dry: [number, number, number] = [.7, .6, .33], pebbleRgb: [number, number, number] = [.55, .53, .5];
  // Moss turns yellower towards the light and browner where it dries; snow takes a cool tint in its hollows.
  const mossYellow: [number, number, number] = [plant[0] * 1.3, plant[1] * 1.08, plant[2] * .55], mossDry: [number, number, number] = [.52, .44, .26];
  const hollow: [number, number, number] = [.8, .87, .97];
  const lean0 = rnd(0, 0, seed + 30);
  const reach = Math.ceil(bladeLength * 1.4 + .5);
  const patches = num(p, "patches");
  // Grass density per blade cell: low-frequency patches where the cover thins and dries.
  let patch: Float32Array | undefined;
  if (kind === "grass") {
    patch = new Float32Array(G * G);
    for (let y = 0; y < G; y += 1) for (let x = 0; x < G; x += 1) patch[y * G + x] = smoothstep(.3, .7, fbm01((x + .5) / G, (y + .5) / G, 3, 4, seed + 37));
  }
  const rgb: [number, number, number] = [0, 0, 0];
  each(f, (idx, u, v) => {
    const s = fbm(u, v, 4, 4, 5, seed);
    let h: number, shade: number;
    if (kind === "snow") {
      // Soft, wind-smoothed drifts: broad relief, little tone variation, the hollows a little cooler.
      const drift = fbm(u, v, 2, 2, 4, seed + 40);
      h = .45 + .2 * drift + .07 * fbm(u, v, 8, 8, 4, seed + 1);
      shade = 1 + .03 * s;
    } else {
      h = .4 + .15 * s + (kind === "sand" ? .03 : .1) * fbm(u, v, 16, 16, 3, seed + 1);
      shade = 1 + .18 * s;
    }
    let rough = roughness;
    rgb[0] = soil[0]; rgb[1] = soil[1]; rgb[2] = soil[2];
    if (kind === "snow") {
      const grain = gradientNoise(u * 384, v * 384, 384, 384, seed + 2);
      h += .012 * grain; shade *= 1 + .025 * grain;
      const cool = clamp01((.55 - h) * 2.2) * .8;
      for (let k = 0; k < 3; k += 1) rgb[k as 0] = mix(rgb[k as 0], rgb[k as 0] * hollow[k]!, cool);
      // Sparse glints: a few smooth, bright crystals per cell of a fine lattice.
      const w = worley(u, v, 160, 160, .9, seed + 41);
      if (unitF32(w.id) < .12 && w.f1 < .14) { const g = 1 - w.f1 / .14; shade *= 1 + .12 * g; rough -= .45 * g; }
    }
    if (kind === "tilled") {
      // Ploughed rows: rounded ridges and furrows across v (their crests run along u), slightly wavering, with clods
      // on top. `ripples` is how far the rows replace the open soil; the furrows are darker.
      const t = v * rippleCount + .05 * fbm(u, v, 2, 2, 3, seed + 50);
      const ridge = .5 - .5 * cosTurn(t);
      const clod = fbm(u, v, 4 * rippleCount, 4 * rippleCount, 3, seed + 51);
      h = mix(h, .15 + .65 * ridge + .08 * clod, ripples);
      shade *= 1 + ripples * (.24 * (ridge - .5) + .06 * clod);
      rough -= .04 * ripples * (1 - ridge);
    }
    if (kind === "sand") {
      const grain = gradientNoise(u * 256, v * 256, 256, 256, seed + 2);
      h += .04 * grain; shade *= 1 + .07 * grain;
      if (ripples > 0) {
        const t = v * rippleCount + .35 * fbm(u, v, 2, 2, 3, seed + 3);
        const r = fract(t), crest = r < .7 ? r / .7 : (1 - r) / .3;
        h += ripples * .3 * (crest - .5); shade *= 1 + ripples * .1 * (crest - .5);
      }
    }
    const pebbleDensity = kind === "gravel" ? cover : pebbles * .45;
    if (pebbleDensity > 0) {
      for (const layer of kind === "gravel" ? [0, 1] : [0]) {
        const cells = PC * (layer + 1);
        const w = worley(u, v, cells, cells, .85, seed + 4 + layer);
        if (topBits(w.id, 0, 10) / 1024 < pebbleDensity) {
          const r = .3 + .25 * (topBits(w.id, 10, 8) / 255);
          if (w.f1 < r) {
            const d = w.f1 / r, dome = Math.sqrt(1 - d * d);
            const ph = .45 + .4 * dome - .15 * layer;
            if (ph > h) {
              h = ph;
              const tone = .62 + .3 * (topBits(w.id, 18, 8) / 255);
              const warm = topBits(w.id, 26, 4) / 15;
              for (let k = 0; k < 3; k += 1) rgb[k as 0] = mix(pebbleRgb[k]!, soil[k]!, .45 + .4 * warm);
              shade = tone * (.75 + .3 * dome);
              rough = roughness - .1;
            }
          }
        }
      }
    }
    if (kind === "grass" && cover > 0) {
      const gx = u * G, gy = v * G, cx = Math.floor(gx), cy = Math.floor(gy);
      let best = -1, bestT = 0, bestDry = 0, bestTone = 1;
      for (let j = -reach; j <= reach; j += 1) {
        for (let i = -reach; i <= reach; i += 1) {
          const ax = mod(cx + i, G), ay = mod(cy + j, G);
          for (let b = 0; b < 2; b += 1) {
            // A blade's shape from one pcg3d: lane 0 its presence and root (top 10, then 8 and 8 bits), lanes 1 and 2 its
            // lean and length. Its look from a second: height jitter, tone and dryness.
            const shape = cell(ax * 2 + b, ay, seed + 31), hb = shape[0]!;
            const thin = 1 - patch![ay * G + ax]!;
            if (topBits(hb, 0, 10) / 1024 >= cover * (1 - patches * thin)) continue;
            const rx = cx + i + topBits(hb, 10, 8) / 256, ry = cy + j + topBits(hb, 18, 8) / 256;
            const angle = lean0 + (1 - lean) * (unitF32(shape[1]!) - .5);
            const len = bladeLength * (.6 + .8 * unitF32(shape[2]!));
            const dx = cosTurn(angle) * len, dy = cosTurn(angle - .25) * len;
            const px = gx - rx, py = gy - ry;
            const t = clamp01((px * dx + py * dy) / (len * len));
            const ex = px - t * dx, ey = py - t * dy;
            const width = .22 * (1 - .8 * t);
            if (ex * ex + ey * ey < width * width) {
              const look = cell(ax * 2 + b, ay, seed + 34);
              const bh = .45 + .5 * t + .05 * unitF32(look[0]!);
              if (bh > best) {
                best = bh; bestT = t; bestTone = .82 + .36 * unitF32(look[1]!);
                bestDry = unitF32(look[2]!) < dryness + .5 * patches * thin ? 1 : 0;
              }
            }
          }
        }
      }
      shade *= 1 - .25 * cover;
      if (best > h) {
        h = best;
        const blade = bestDry ? dry : plant;
        rgb[0] = blade[0]; rgb[1] = blade[1]; rgb[2] = blade[2];
        shade = (.6 + .55 * bestT) * bestTone;
        rough = roughness - .05;
      }
    }
    if (kind === "moss" && cover > 0) {
      // Rounded cushions of billowed noise (|gradient noise| over three octaves, warped): soft tops with creases between
      // them, never a cell network. A fine fibrous pile sits on top; thinner, drier patches let the soil show through.
      // Tone and yellowing drift slowly across the carpet, the yellow strongest on the cushion tops.
      const wu = .6 / M * fbm(u, v, 3, 3, 3, seed + 45), wv = .6 / M * fbm(u, v, 3, 3, 3, seed + 46);
      let billow = 0, amp = 1, norm = 0;
      for (let o = 0, fq = M; o < 3; o += 1, fq *= 2) { billow += amp * Math.abs(gradientNoise((u + wu) * fq, (v + wv) * fq, fq, fq, seed + 42 + o)); norm += amp; amp *= .45; }
      const cushion = clamp01(billow / norm * 1.5);
      const pile = .6 * gradientNoise(u * M * 8, v * M * 8, M * 8, M * 8, seed + 43) + .4 * fbm(u, v, M * 3, M * 3, 2, seed + 44);
      const thin = 1 - smoothstep(.3, .7, fbm01(u, v, 3, 4, seed + 37));
      const present = smoothstep(.18, .38, cover * (1 - patches * thin) * (.45 + .55 * cushion) + .08 * pile);
      if (present > 0) {
        const mh = .5 + .35 * cushion + .06 * pile;
        h = mix(h, Math.max(h, mh), present);
        const yellow = .45 * fbm01(u, v, 4, 3, seed + 48) * (.5 + .5 * cushion);
        const browned = clamp01(dryness * (1.6 * fbm01(u, v, 6, 3, seed + 49) + .6 * thin) - .35 + .25 * pile);
        for (let k = 0; k < 3; k += 1) rgb[k as 0] = mix(rgb[k as 0], mix(mix(plant[k]!, mossYellow[k]!, yellow), mossDry[k]!, browned), present);
        shade = mix(shade, (.62 + .4 * cushion) * (1 + .3 * pile), present);
        rough = mix(rough, Math.min(1, roughness + .04), present);
      }
    }
    if (moisture > 0) { shade *= 1 - .35 * moisture; rough -= .3 * moisture; }
    put(f, idx, rgb, shade, h, rough, 0);
  });
};

/** One course's units: cut positions over the tile (0 … 1), the course's offset and each unit's global index. */
interface Course { cuts: number[]; offset: number; units: number[] }

const roof: Generator = (f, p, seed) => {
  const slate = str(p, "pattern") === "slate", C = num(p, "courses"), wMin = num(p, "widthMin"), wMax = num(p, "widthMax"), gap = num(p, "gap");
  const T = num(p, "taper"), grainAmount = num(p, "grain"), variation = num(p, "variation"), tint = num(p, "tint"), chips = num(p, "chips");
  const curl = num(p, "curl"), moss = num(p, "moss"), missing = num(p, "missing"), grime = num(p, "grime"), roughness = num(p, "roughness");
  const base = hexRgb(str(p, "colour"));
  // Each course is filled exactly with units of random width (so it tiles), then shifted by its own offset so the
  // joints break from course to course, as the Outpost kit's `roof_maps`.
  const courses: Course[] = [];
  let count = 0;
  for (let r = 0; r < C; r += 1) {
    const cuts = [0];
    for (let i = 0; cuts[cuts.length - 1]! < 1; i += 1) cuts.push(cuts[cuts.length - 1]! + wMin + rnd(i, r, seed + 1) * (wMax - wMin));
    const total = cuts[cuts.length - 1]!;
    courses.push({ cuts: cuts.map((x) => x / total), offset: rnd(r, 0, seed + 2), units: Array.from({ length: cuts.length - 1 }, () => count++) });
  }
  if (count > ROOF_UNIT_IDS) throw new MaterialPresetError(`${count} roof units do not fit ${ROOF_UNIT_IDS} ids`, "courses");
  // The order units go missing in (and the id a wear mask carries): units sorted by a hash, ties by index.
  const order = Array.from({ length: count }, (_, k) => k).sort((a, b) => cellBits(a, 0, seed + 3) - cellBits(b, 0, seed + 3) || a - b);
  const rank = new Int32Array(count);
  order.forEach((k, i) => { rank[k] = i; });
  const gone = Math.ceil(count * ROOF_MISSING_SHARE * missing);
  const mossRgb: [number, number, number] = [.24, .3, .13];
  const rgb: [number, number, number] = [0, 0, 0];
  const mask = f.mask!;
  each(f, (idx, u, v) => {
    const t = v * C, row = mod(Math.floor(t), C), fy = t - Math.floor(t);
    const course = courses[row]!;
    const uu = fract(u + course.offset);
    let i = 0;
    while (i < course.units.length - 1 && uu >= course.cuts[i + 1]!) i += 1;
    const a = course.cuts[i]!, b = course.cuts[i + 1]!, k = course.units[i]!;
    const lu = (uu - a) / (b - a);
    const joint = gap > 0 ? clamp01(Math.min(uu - a, b - uu) / gap) : 1;
    // Chips and splits are shallower than the joints: 1 on the shingle, 0 where a piece is gone.
    let chip = 1;
    if (chips > 0) {
      // A ragged lower edge, and now and then a corner bitten off; what is gone shows the shadowed course beneath.
      const ragged = chips * (.002 + .01 * (.5 + .5 * gradientNoise(u * 40, row + .5, 40, C, seed + 4)));
      const below = (1 - fy) / C;
      let e = below - ragged;
      if (rnd(k, 1, seed + 5) < chips * .6) {
        const corner = rnd(k, 2, seed + 5) < .5 ? uu - a : b - uu, bite = (.03 + .05 * rnd(k, 3, seed + 5)) * chips;
        e = Math.min(e, (corner + below - bite) * .7071067811865476);
      }
      chip = clamp01(e / Math.max(gap * .5, .002));
      if (rnd(k, 6, seed + 5) < chips * .3) {
        // A thin split along the grain, wandering up from the lower edge and closing as it goes.
        const reach = .25 + .5 * rnd(k, 8, seed + 5);
        if (fy > 1 - reach) {
          const at = a + (b - a) * (.25 + .5 * rnd(k, 7, seed + 5)) + .004 * gradientNoise(row + .5, fy * 6, C, 6, seed + 9 + k);
          chip *= .5 + .5 * clamp01((Math.abs(uu - at) - .0012 * (fy - 1 + reach) / reach) / .0015);
        }
      }
    }
    const taper = 1 - T + T * fy;
    const g = .5 + .5 * (slate ? fbm(u, v, 16, 16 * C / 4, 3, seed + 7) : fbm(u, v, 24, C, 3, seed + 7));
    const value = rnd(k, 4, seed + 6);
    const solid = joint * (.55 + .45 * chip);
    let h = .87 * (solid * taper + grainAmount * g);
    if (curl > 0) h += .87 * curl * .3 * fy * (2 * lu - 1) * (2 * lu - 1) * joint;
    let shade = (.94 + variation * (value - .5)) * (1 + grainAmount * 1.0666666666666667 * (g - .5)) * (.75 + .25 * taper) * (.35 + .65 * joint) * (.7 + .3 * chip);
    let rough = roughness + (1 - solid) * .1;
    const hue = tint * .12 * (rnd(k, 5, seed + 6) - .5);
    rgb[0] = base[0] * (1 + hue); rgb[1] = base[1]; rgb[2] = base[2] * (1 - hue);
    // Wear data, as the Outpost kit's wear masks: grime, and where moss settles first (the joints and lower edges).
    const grimeAt = .12 * fbm01(u, v, 3, 4, seed + 12);
    const n = fbm01(u, v, 5, 4, seed + 11);
    const dark = Math.max(1 - joint, .4 * smoothstep(.6, 1, fy));
    const mossOnset = 1 - clamp01((n - .32) * 4) * (.35 + .65 * dark);
    mask.id[idx] = (rank[k]! + .5) / ROOF_UNIT_IDS; mask.grime[idx] = grimeAt; mask.moss[idx] = mossOnset;
    if (grime > 0) shade *= 1 - grime * grimeAt;
    // Where this unit's recess would be if it went missing, for every unit (the wear mask's A channel), so a shader can
    // drop any occurrence of a unit with the baked look: a dark brown recess (the shadowed underlayment), whose extent
    // and outline vary by unit: often a stub of the shingle stays at the top, broken off along a ragged, slanting line,
    // and now and then a sliver along one side. Every visible edge (break, sides, lower edge) is soft. 0 is untouched,
    // up to RECESS_STUB the broken piece left behind (weathered and shadowed along its break), from RECESS_HOLE the hole.
    const r1 = rnd(k, 11, seed + 14), r2 = rnd(k, 12, seed + 14), r3 = rnd(k, 13, seed + 14);
    const nz = gradientNoise(u * 48, v * 48, 48, 48, seed + 15);
    const stub = r2 < .3 ? 0 : .12 + .4 * rnd(k, 10, seed + 14);
    const brk = stub > 0 ? Math.min(.6, Math.max(0, stub + (r1 - .5) * .5 * (lu - .5) + .04 * nz)) : 0;
    const sliver = r3 < .4 ? (.12 + .25 * rnd(k, 14, seed + 14)) * (1 + .25 * gradientNoise(u * 12, v * 12, 12, 12, seed + 16)) : 0;
    const across = rnd(k, 15, seed + 14) < .5 ? lu - sliver : 1 - lu - sliver;
    let recessAt: number;
    if (fy >= brk && across > 0) {
      const toSide = Math.min(lu, 1 - lu, across) * (b - a), toLower = (1 - fy) / C, toTop = (fy - brk) / C;
      recessAt = mix(RECESS_HOLE, 1, smoothstep(0, .02 + .03 * r1, Math.min(toSide, toLower, toTop) + .008 * nz));
    } else {
      recessAt = RECESS_STUB * (.4 + .6 * (1 - smoothstep(0, .01, Math.max((brk - fy) / C, -across * (b - a)))));
    }
    mask.recess[idx] = recessAt;
    const isGone = rank[k]! < gone;
    if (isGone) {
      // Baked as a shader would: towards the recess's dark brown by the A channel; the hole itself is flat and rough.
      const deep = (.3 + .16 * rnd(k, 16, seed + 14)) / Math.max(shade, .2);
      shade *= mix(1, deep, recessAt);
      if (recessAt >= RECESS_HOLE) { h = 0; rough = .95; }
    }
    if (moss > 0) {
      // A little moss also settles in the recess of a missing unit, which still reads as a dark gap.
      const m = clamp01((n - .62 + .3 * moss) * 4) * (.35 + .65 * dark) * moss * (isGone ? .3 : 1);
      for (let c = 0; c < 3; c += 1) rgb[c as 0] = mix(rgb[c as 0], mossRgb[c]! * (.75 + .5 * n) / Math.max(shade, .2), .55 * m);
      rough += .1 * m; h += .05 * m;
    }
    put(f, idx, rgb, shade, h, rough, 0);
  });
};

const paper: Generator = (f, p, seed) => {
  const G = num(p, "grainCells"), grain = num(p, "grain"), fibres = num(p, "fibres"), F = num(p, "fibreCount");
  const mottle = num(p, "mottle"), M = num(p, "mottleScale"), roughness = num(p, "roughness"), base = hexRgb(str(p, "colour"));
  // Fibres: noise stretched eight times along u, its zero crossings sharpened to thin lines.
  const along = Math.max(1, Math.round(F / 8));
  each(f, (idx, u, v) => {
    const cloud = fbm(u, v, M, M, 4, seed);
    const pulp = gradientNoise(u * G, v * G, G, G, seed + 1) * .7 + .3 * gradientNoise(u * 2 * G, v * 2 * G, 2 * G, 2 * G, seed + 2);
    let line = 1 - Math.abs(gradientNoise(u * along, v * F, along, F, seed + 3));
    line *= line; line *= line; line *= line;
    const fibre = line * smoothstep(.35, .65, fbm01(u, v, 4, 3, seed + 4));
    const h = .5 + mottle * .14 * cloud + grain * .1 * pulp + fibres * .14 * fibre;
    const shade = (1 + mottle * .05 * cloud) * (1 + grain * .035 * pulp) * (1 + fibres * .035 * fibre);
    put(f, idx, base, shade, h, roughness - .03 * fibres * fibre + .02 * grain * pulp, 0);
  });
};

const GENERATORS: Readonly<Record<MaterialFamily, Generator>> = { cloth, leather, metal, wood, stone, ground, roof, paper };

// --- output ----------------------------------------------------------------------------------------------------------

/** One material as canonical RGBA8 images, rows top first. */
export interface MaterialMaps {
  size: number;
  /** sRGB colour, opaque. */
  baseColor: Uint8Array;
  /** Tangent-space normal, OpenGL convention (+Y up the image, as glTF expects), linear data. */
  normal: Uint8Array;
  /** Grey roughness, linear data. */
  roughness: Uint8Array;
  /** Grey metallic, linear data. */
  metallic: Uint8Array;
  /** Grey height, linear data (0 low, 255 high). */
  height: Uint8Array;
  /** glTF metallicRoughness layout: R ambient occlusion (255), G roughness, B metallic. */
  orm: Uint8Array;
  /** Garment families: the library's neutral shading (linear luminance over its 99th percentile, sRGB grey) and its mean. */
  neutral?: Uint8Array;
  meanShade?: number;
  /**
   * Roof family: the Outpost kit's wear-mask layout (docs/outpost-kit.md#wear-masks), linear data. R the pixel's unit id
   * `(rank + 0.5) / 64` in the hashed order units go missing in, G how much full wear darkens it, B the wear from which
   * moss settles (1 never).
   */
  wearMask?: Uint8Array;
}

const round9 = (x: number) => Math.round(x * 1e9) / 1e9;
const srgbToLinear = (c: number) => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
let linearTable: Float64Array | undefined;
let midTable: Float64Array | undefined;
/** sRGB byte → linear, rounded to 1e-9 so engine differences in `**` cannot change a result. */
function linearOf(byte: number) {
  if (!linearTable) { linearTable = new Float64Array(256); for (let b = 0; b < 256; b += 1) linearTable[b] = round9(srgbToLinear(b / 255)); }
  return linearTable[byte]!;
}
/** Linear → nearest sRGB byte, by the table of midpoints between adjacent bytes. */
function srgbByte(linear: number) {
  if (!midTable) { midTable = new Float64Array(255); for (let b = 0; b < 255; b += 1) midTable[b] = round9(srgbToLinear((b + .5) / 255)); }
  let lo = 0, hi = 255;
  while (lo < hi) { const m = (lo + hi) >> 1; if (linear < midTable[m]!) hi = m; else lo = m + 1; }
  return lo;
}
const byte = (x: number) => Math.round(clamp01(x) * 255);

/** Builds every map of a normalized preset. */
export function generateMaterial(preset: MaterialPreset, { offset = [0, 0] }: { offset?: readonly [number, number] } = {}): MaterialMaps {
  const size = preset.size, count = size * size;
  const f: Fields = {
    size, ox: offset[0], oy: offset[1], turn: preset.turn ?? 0, r: new Float32Array(count), g: new Float32Array(count), b: new Float32Array(count),
    h: new Float32Array(count), rough: new Float32Array(count), metal: new Float32Array(count),
    ...(preset.family === "roof" ? { mask: { id: new Float32Array(count), grime: new Float32Array(count), moss: new Float32Array(count), recess: new Float32Array(count) } } : {}),
  };
  GENERATORS[preset.family](f, preset.params, materialStream(preset.seed, preset.family));
  const baseColor = new Uint8Array(count * 4), roughness = new Uint8Array(count * 4);
  const metallic = new Uint8Array(count * 4), height = new Uint8Array(count * 4), orm = new Uint8Array(count * 4);
  // Slopes are taken per tile, so the same preset at another size has the same relief.
  const normal = normalFromHeight(f.h, size, (num(preset.params, "normalStrength") * size) / 64);
  for (let i = 0; i < count; i += 1) {
    const o = i * 4;
    baseColor[o] = byte(f.r[i]!); baseColor[o + 1] = byte(f.g[i]!); baseColor[o + 2] = byte(f.b[i]!); baseColor[o + 3] = 255;
    const rb = byte(f.rough[i]!), mb = byte(f.metal[i]!), hb = byte(f.h[i]!);
    roughness[o] = roughness[o + 1] = roughness[o + 2] = rb; roughness[o + 3] = 255;
    metallic[o] = metallic[o + 1] = metallic[o + 2] = mb; metallic[o + 3] = 255;
    height[o] = height[o + 1] = height[o + 2] = hb; height[o + 3] = 255;
    orm[o] = 255; orm[o + 1] = rb; orm[o + 2] = mb; orm[o + 3] = 255;
  }
  const maps: MaterialMaps = { size, baseColor, normal, roughness, metallic, height, orm };
  if (f.mask) {
    const wearMask = new Uint8Array(count * 4);
    for (let i = 0; i < count; i += 1) {
      wearMask[i * 4] = byte(f.mask.id[i]!); wearMask[i * 4 + 1] = byte(f.mask.grime[i]!); wearMask[i * 4 + 2] = byte(f.mask.moss[i]!); wearMask[i * 4 + 3] = byte(f.mask.recess[i]!);
    }
    maps.wearMask = wearMask;
  }
  if (MATERIAL_FAMILY_SPECS[preset.family].garmentFamily) Object.assign(maps, neutralShading(baseColor, count));
  return maps;
}

/** The garment library's neutral shading (asset-tooling's `neutralShade` in scripts/build-humanoid-clothing.ts). */
export function neutralShading(baseColor: Uint8Array, count: number): { neutral: Uint8Array; meanShade: number } {
  const lum = new Float64Array(count);
  for (let i = 0; i < count; i += 1) lum[i] = .2126 * linearOf(baseColor[i * 4]!) + .7152 * linearOf(baseColor[i * 4 + 1]!) + .0722 * linearOf(baseColor[i * 4 + 2]!);
  const top = Float64Array.from(lum).sort()[Math.floor(count * .99)]! || 1;
  const neutral = new Uint8Array(count * 4);
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    const g = srgbByte(Math.min(1, lum[i]! / top));
    neutral[i * 4] = neutral[i * 4 + 1] = neutral[i * 4 + 2] = g; neutral[i * 4 + 3] = 255;
    sum += linearOf(g);
  }
  return { neutral, meanShade: Math.round((sum / count) * 1e4) / 1e4 + 0 };
}

/** The channels a build writes, in order. */
export const MATERIAL_CHANNELS = ["baseColor", "normal", "roughness", "metallic", "height", "orm", "neutral", "wearMask"] as const;
export type MaterialChannel = (typeof MATERIAL_CHANNELS)[number];
