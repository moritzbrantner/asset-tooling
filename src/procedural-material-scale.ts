// Physical scale of procedural materials (#878): what a preset's per-tile parameters mean in metres, how to keep those
// sizes when the tile changes, and the texel density of a preset or layered recipe. Contract:
// docs/procedural-materials.md#physical-scale.
//
// The generator counts features per tile (boards, threads, stones, courses) or measures them in tiles (roof unit widths
// and joints), so a feature's size in metres depends on `metresPerTile`. Mask terms (#877) are already in metres. This
// module adds no new generator input: it converts between the two, and a physical edit becomes the nearest valid value of
// the existing parameter, failing rather than clamping when no valid value is near.
import { MATERIAL_FAMILY_SPECS, MATERIAL_SIZES, MaterialPresetError, normalizeMaterialPreset, paramApplies, type MaterialFamily, type MaterialPreset, type MaterialSize, type ParamSpec } from "./procedural-materials.ts";
import { layerRepeat, type MaterialRecipe } from "./procedural-material-layers.ts";

/**
 * A parameter with a physical size: `count` features per tile (size = tile / value; `zeroIsTile` reads 0 as one feature
 * the whole tile long) or a length in `tiles` (size = value × tile).
 */
export interface PhysicalParam { kind: "count" | "tiles"; feature: string; zeroIsTile?: boolean }

export const PHYSICAL_PARAMS: Readonly<Record<MaterialFamily, Readonly<Record<string, PhysicalParam>>>> = {
  cloth: { threads: { kind: "count", feature: "thread spacing" } },
  leather: { grain: { kind: "count", feature: "grain cell" }, creaseScale: { kind: "count", feature: "crease spacing" } },
  metal: { dentCells: { kind: "count", feature: "dent spacing" }, rustScale: { kind: "count", feature: "rust patch" } },
  wood: {
    planks: { kind: "count", feature: "board width" }, boardsPerRow: { kind: "count", feature: "board length", zeroIsTile: true },
    furrows: { kind: "count", feature: "bark ridge spacing" },
  },
  stone: { cells: { kind: "count", feature: "stone size" }, layers: { kind: "count", feature: "bed thickness" } },
  ground: { blades: { kind: "count", feature: "blade cell" }, pebbleCells: { kind: "count", feature: "pebble cell" }, rippleCount: { kind: "count", feature: "ripple or furrow spacing" } },
  paper: { grainCells: { kind: "count", feature: "grain cell" }, fibreCount: { kind: "count", feature: "fibre spacing" }, mottleScale: { kind: "count", feature: "mottle patch" } },
  roof: {
    courses: { kind: "count", feature: "course height" }, widthMin: { kind: "tiles", feature: "narrowest unit" }, widthMax: { kind: "tiles", feature: "widest unit" },
    gap: { kind: "tiles", feature: "joint falloff" },
  },
};

const numberSpec = (family: MaterialFamily, key: string) => {
  const spec = MATERIAL_FAMILY_SPECS[family].params.find((p) => p.key === key);
  return spec?.kind === "number" ? spec as Extract<ParamSpec, { kind: "number" }> : undefined;
};
const decimals = (step: number) => Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
const snap = (value: number, min: number, step: number) => Number((min + Math.round((value - min) / step) * step).toFixed(decimals(step)));

/** A parameter's size in metres at the preset's tile, or undefined when it has none. */
export function physicalSize(preset: Pick<MaterialPreset, "family" | "metresPerTile" | "params">, key: string): number | undefined {
  const physical = PHYSICAL_PARAMS[preset.family][key], value = preset.params[key];
  if (!physical || typeof value !== "number") return undefined;
  if (physical.kind === "tiles") return value * preset.metresPerTile;
  return value === 0 ? (physical.zeroIsTile ? preset.metresPerTile : undefined) : preset.metresPerTile / value;
}

/**
 * The valid parameter value nearest to a feature size of `metres` at the preset's tile (snapped to the parameter's step).
 * Fails when even the nearest value lies outside the parameter's range, rather than clamping.
 */
export function paramForPhysicalSize(preset: Pick<MaterialPreset, "family" | "metresPerTile">, key: string, metres: number): number {
  const physical = PHYSICAL_PARAMS[preset.family][key], spec = numberSpec(preset.family, key);
  if (!physical || !spec) throw new MaterialPresetError(`${preset.family} has no physical parameter ${key}`, key);
  if (!Number.isFinite(metres) || metres <= 0) throw new MaterialPresetError(`${spec.label}: a size is a positive number of metres`, key);
  const value = snap(physical.kind === "tiles" ? metres / preset.metresPerTile : preset.metresPerTile / metres, spec.min, spec.step);
  if (value < spec.min || value > spec.max) {
    const at = (v: number) => (physical.kind === "tiles" ? v * preset.metresPerTile : preset.metresPerTile / v);
    const [a, b] = [at(spec.min), at(spec.max)].sort((x, y) => x - y);
    throw new MaterialPresetError(`${spec.label}: ${formatMetres(metres)} is outside ${formatMetres(a!)}–${formatMetres(b!)} at ${preset.metresPerTile} m per tile`, key);
  }
  return value;
}

/** Metres as cm or mm when small, for labels. */
export function formatMetres(metres: number): string {
  if (metres >= 1) return `${Number(metres.toFixed(3))} m`;
  if (metres >= .01) return `${Number((metres * 100).toFixed(2))} cm`;
  return `${Number((metres * 1000).toFixed(2))} mm`;
}

/**
 * The preset at another tile size. With `keepFeatureSizes` every physical parameter that applies moves to the valid value
 * nearest its current size in metres (the result's `drift` is each one's relative size error); a size no valid value
 * reaches fails. Parameters that only another pattern uses stay. Without it the parameters stay and every feature scales
 * with the tile.
 */
export function retileMaterialPreset(preset: MaterialPreset, metresPerTile: number, { keepFeatureSizes = true } = {}): { preset: MaterialPreset; drift: Record<string, number> } {
  const params = { ...preset.params }, drift: Record<string, number> = {};
  if (keepFeatureSizes) {
    for (const key of Object.keys(PHYSICAL_PARAMS[preset.family])) {
      const before = physicalSize(preset, key);
      // Parameters another pattern uses keep their value, so a retile adds no override they do not need.
      const spec = MATERIAL_FAMILY_SPECS[preset.family], param = spec.params.find((x) => x.key === key)!;
      if (before === undefined || params[key] === 0 || !paramApplies(spec, param, preset.params)) continue;
      params[key] = paramForPhysicalSize({ family: preset.family, metresPerTile }, key, before);
      const after = physicalSize({ family: preset.family, metresPerTile, params }, key)!;
      drift[key] = Math.round((after / before - 1) * 1e4) / 1e4 + 0;
    }
  }
  return { preset: normalizeMaterialPreset({ ...preset, metresPerTile, params }), drift };
}

/** Texel density of one map: texels per metre. */
export const texelsPerMetre = (size: number, metresPerTile: number) => Math.round(size / metresPerTile * 100) / 100;

/** The material size that gives exactly `density` texels per metre at this tile, if one does. */
export function sizeForTexelDensity(density: number, metresPerTile: number): MaterialSize | undefined {
  return MATERIAL_SIZES.find((s) => Math.abs(s / metresPerTile - density) <= 1e-9 * density);
}

export interface TexelDensityReport {
  base: { id: string; size: number; metresPerTile: number; texelsPerMetre: number };
  /** Material layers: their own texel density (size × repeats over the base tile) and its ratio to the base's. */
  layers: { id: string; preset: string; size: number; metresPerTile: number; repeat: number; texelsPerMetre: number; ratio: number }[];
  /** Every material layer has the base's texel density. */
  uniform: boolean;
  /** With a target (a consumer's texels per metre): the base's ratio to it. */
  target?: { texelsPerMetre: number; ratio: number; matches: boolean };
}

/** Texel density of a preset or recipe, optionally against a consumer's `target` texels per metre. */
export function texelDensity(input: { preset: MaterialPreset; recipe?: undefined } | { recipe: MaterialRecipe; preset?: undefined }, target?: number): TexelDensityReport {
  const base = input.recipe ? input.recipe.base : input.preset;
  const baseDensity = texelsPerMetre(base.size, base.metresPerTile);
  const layers = (input.recipe?.layers ?? []).flatMap((layer) => {
    if (layer.kind !== "material") return [];
    const repeat = layerRepeat(base, layer.preset), density = texelsPerMetre(layer.preset.size, layer.preset.metresPerTile);
    return [{ id: layer.id, preset: layer.preset.id, size: layer.preset.size, metresPerTile: layer.preset.metresPerTile, repeat, texelsPerMetre: density, ratio: Math.round(density / baseDensity * 1e4) / 1e4 }];
  });
  const report: TexelDensityReport = {
    base: { id: input.recipe ? input.recipe.id : base.id, size: base.size, metresPerTile: base.metresPerTile, texelsPerMetre: baseDensity },
    layers, uniform: layers.every((l) => l.ratio === 1),
  };
  if (target !== undefined) {
    const ratio = Math.round(baseDensity / target * 1e4) / 1e4;
    report.target = { texelsPerMetre: target, ratio, matches: ratio === 1 };
  }
  return report;
}
