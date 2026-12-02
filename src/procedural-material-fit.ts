// Reference-guided parameter fitting (#882, docs/procedural-materials.md#reference-guided-fitting): an experiment that
// fits an existing procedural preset to a licensed reference texture with a bounded, deterministic parameter search and
// explicit visual metrics. No model runtime: every metric below is a few lines of arithmetic over the pixels, every
// candidate is an ordinary preset of the generator, and the result is an ordinary derived preset (#878) that a person
// reviews like any other. Nothing approves it automatically.
//
// The module is pure (no Node or DOM imports), so the CLI (scripts/fit-procedural-material.ts) and Material Studio
// measure with the same code. It uses only IEEE arithmetic, Math.sqrt/abs/floor/round/min/max and the generator's own
// sRGB tables (rounded to 1e-9), summed in a fixed order, so the same inputs give the same scores and the same preset
// bytes in Bun and in the browser.
import { MATERIAL_FAMILY_SPECS, generateMaterial, normalizeMaterialPreset, type MaterialMaps, type MaterialPreset, type ParamValue } from "./procedural-materials.ts";
import { variantSeed } from "./procedural-material-variants.ts";

export const PROCEDURAL_MATERIAL_FIT_SCHEMA = "procedural-material-fit-v1";
export const PROCEDURAL_MATERIAL_FIT_REFERENCE_SCHEMA = "procedural-material-fit-reference-v1";
export const PROCEDURAL_MATERIAL_FIT_REPORT_SCHEMA = "procedural-material-fit-report-v1";
/** Bump when a metric, the objective or the search changes what it returns for unchanged inputs. */
export const PROCEDURAL_MATERIAL_FIT_VERSION = 1;

/** A rectangle of the reference (and of a candidate, at the reference's size) in texels, rows top first. */
export interface FitRegion { x: number; y: number; width: number; height: number }
export type FitRegionName = "train" | "heldOut";

/**
 * A reference texture prepared for fitting: two square RGBA8 images over one tile, at the size the metrics compare at.
 * `surface`: sRGB base colour in RGB, height in A (normalised 1st–99th percentile). `detail`: the OpenGL (+Y) normal in
 * RGB, linear roughness in A. `regions` splits it into the half the search sees and the half it never sees.
 */
export interface FitReference {
  id: string;
  label: string;
  metresPerTile: number;
  size: number;
  surface: Uint8Array;
  detail: Uint8Array;
  regions: Record<FitRegionName, FitRegion>;
}

/** What one candidate or the reference measures over a region. */
export interface RegionStats {
  /** Mean linear RGB and the sRGB colour it is (the reference's diffuse has its shadows baked in). */
  meanLinear: [number, number, number];
  meanHex: string;
  /** Mean of each sRGB byte channel, the generator's own colour domain (it multiplies its sRGB colour by a shade). */
  meanSrgb: [number, number, number];
  /** Coefficient of variation of linear luminance: std / mean. */
  contrast: number;
  /** Histogram of luminance / mean luminance, TONE_BINS bins of TONE_BIN_WIDTH from 0, shares summing to 1. */
  tone: number[];
  /**
   * The spread of the chromaticity (r, g) = (R, G) / (R + G + B) after dividing each linear channel by its region mean:
   * [std r, std g, correlation]. How the hue varies around the mean colour, whatever that colour is.
   */
  chroma: [number, number, number];
  /** RMS luminance detail per octave (2^k texels), over the mean luminance: where the contrast lives. */
  bands: number[];
  /** Share of height detail energy per octave: the relief's shape, not its (unknown) depth. */
  relief: number[];
  /** Mean tilt of the normal, 1 − n.z, after averaging the normals to this size. */
  tilt: number;
  /** Mean roughness, 0–1. */
  roughness: number;
  /** Horizontal over vertical luminance gradient energy (1 isotropic). Reported only: no generator here can steer it. */
  anisotropy: number;
}

export const TONE_BINS = 50, TONE_BIN_WIDTH = .05;
/** Octaves the band metrics measure: detail at 1, 2, 4 … 64 texels of the fit size. */
export const BAND_OCTAVES = 7;

export interface FitWeights { tone: number; chroma: number; bands: number; relief: number; colour: number; tilt: number; roughness: number }
export const DEFAULT_FIT_WEIGHTS: FitWeights = { tone: 1, chroma: 1, bands: 1, relief: .5, colour: 1, tilt: .5, roughness: .5 };

/** Each metric's distance from the reference; `structure` is what the search minimises, `total` everything weighted. */
export interface FitDistances { colour: number; tone: number; chroma: number; bands: number; relief: number; tilt: number; roughness: number; structure: number; total: number }

/**
 * What each metric measures and what it cannot see, as the report and the Studio state them. Every metric is computed
 * over a region of a square tile at the reference's size; the candidate is first reduced to that size the same way.
 */
export const FIT_METRICS: readonly { key: keyof Omit<FitDistances, "structure" | "total">; label: string; measures: string; distance: string; limits: string }[] = [
  {
    key: "colour", label: "Mean colour", measures: "the region's mean linear RGB (its overall hue and brightness)",
    distance: "largest relative difference of the three linear channel means",
    limits: "one number per channel: it hides hue variation, and a scan's diffuse keeps baked shadow and occlusion, so its mean is darker than the stone's albedo",
  },
  {
    key: "tone", label: "Tone distribution", measures: "the histogram of luminance over its mean (50 bins of 0.05) and the coefficient of variation",
    distance: "earth mover's distance between the histograms, in units of the mean, plus the difference of the coefficients of variation",
    limits: "spatially blind: any rearrangement of the same pixels scores the same, and baked shadows count as tone",
  },
  {
    key: "chroma", label: "Hue variation", measures: "the covariance of the chromaticity (r, g) = (R, G) / (R + G + B) after each linear channel is divided by its mean, so it ignores the mean colour",
    distance: "Frobenius norm of the covariances' difference over the reference's",
    limits: "a Gaussian summary: it sees how much and in which direction the hue varies (green moss in brown rock moves it), not where; the scan's chroma noise from the camera counts too",
  },
  {
    key: "bands", label: "Contrast per scale", measures: "RMS luminance detail per octave (Haar box pyramid, 1 to 64 texels), over the mean luminance",
    distance: "sum of absolute differences per octave over the reference's sum",
    limits: "isotropic and phase-blind: straight Voronoi cracks and organic cracks with the same energy per scale score the same; neighbouring octaves leak into each other (box filter)",
  },
  {
    key: "relief", label: "Relief per scale", measures: "the share of height detail energy per octave (the reference's displacement map, the candidate's height)",
    distance: "half the sum of absolute differences of the shares (0 same shape, 1 disjoint)",
    limits: "shape only: a displacement map's depth in metres is not known, so the strength is fitted through the normal tilt instead",
  },
  {
    key: "tilt", label: "Normal tilt", measures: "mean 1 − n.z of the tangent-space normal, after averaging normals to the fit size",
    distance: "relative difference of the means",
    limits: "a mean: it cannot tell a few steep cracks from an evenly bumpy surface; averaging to the fit size removes the finest relief from both sides alike",
  },
  {
    key: "roughness", label: "Roughness", measures: "the region's mean roughness",
    distance: "absolute difference",
    limits: "a mean; the rock pattern's roughness is uniform, so the scan's roughness variation cannot be matched",
  },
];

// --- colour tables (the generator's: sRGB byte ↔ linear, rounded to 1e-9) ---------------------------------------------

const round9 = (x: number) => Math.round(x * 1e9) / 1e9;
const srgbToLinear = (c: number) => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
let linearTable: Float64Array | undefined;
let midTable: Float64Array | undefined;
export function linearOfByte(byte: number) {
  if (!linearTable) { linearTable = new Float64Array(256); for (let b = 0; b < 256; b += 1) linearTable[b] = round9(srgbToLinear(b / 255)); }
  return linearTable[byte]!;
}
export function srgbByteOfLinear(linear: number) {
  if (!midTable) { midTable = new Float64Array(255); for (let b = 0; b < 255; b += 1) midTable[b] = round9(srgbToLinear((b + .5) / 255)); }
  let lo = 0, hi = 255;
  while (lo < hi) { const m = (lo + hi) >> 1; if (linear < midTable[m]!) hi = m; else lo = m + 1; }
  return lo;
}
const hex2 = (b: number) => b.toString(16).padStart(2, "0");
const round6 = (x: number) => Math.round(x * 1e6) / 1e6 + 0;

// --- reduction to the fit size ------------------------------------------------------------------------------------------

/**
 * Reduces a square RGBA8 tile by an integer `factor` with a box filter: colour (RGB, sRGB) averaged in linear light and
 * re-encoded through the midpoint table, A averaged as linear data. The reference fixture and every candidate go
 * through this one function, so both sides are filtered alike.
 */
export function reduceColour(pixels: Uint8Array, size: number, factor: number): Uint8Array {
  const out = size / factor;
  if (!Number.isInteger(out) || out < 1) throw new Error(`a ${size}² tile does not reduce by ${factor}`);
  const result = new Uint8Array(out * out * 4), n = factor * factor;
  for (let y = 0; y < out; y += 1) for (let x = 0; x < out; x += 1) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let j = 0; j < factor; j += 1) for (let i = 0; i < factor; i += 1) {
      const o = ((y * factor + j) * size + x * factor + i) * 4;
      r += linearOfByte(pixels[o]!); g += linearOfByte(pixels[o + 1]!); b += linearOfByte(pixels[o + 2]!); a += pixels[o + 3]!;
    }
    const o = (y * out + x) * 4;
    result[o] = srgbByteOfLinear(r / n); result[o + 1] = srgbByteOfLinear(g / n); result[o + 2] = srgbByteOfLinear(b / n); result[o + 3] = Math.round(a / n);
  }
  return result;
}

/** Reduces a square normal tile by `factor`: decoded unit normals (RGB) averaged and renormalised, A averaged as linear data. */
export function reduceNormal(pixels: Uint8Array, size: number, factor: number): Uint8Array {
  const out = size / factor;
  if (!Number.isInteger(out) || out < 1) throw new Error(`a ${size}² tile does not reduce by ${factor}`);
  const result = new Uint8Array(out * out * 4), n = factor * factor;
  for (let y = 0; y < out; y += 1) for (let x = 0; x < out; x += 1) {
    let nx = 0, ny = 0, nz = 0, a = 0;
    for (let j = 0; j < factor; j += 1) for (let i = 0; i < factor; i += 1) {
      const o = ((y * factor + j) * size + x * factor + i) * 4;
      const vx = pixels[o]! / 127.5 - 1, vy = pixels[o + 1]! / 127.5 - 1, vz = pixels[o + 2]! / 127.5 - 1;
      const len = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
      nx += vx / len; ny += vy / len; nz += vz / len; a += pixels[o + 3]!;
    }
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1, o = (y * out + x) * 4;
    const enc = (v: number) => Math.min(255, Math.max(0, Math.round((v / len * .5 + .5) * 255)));
    result[o] = enc(nx); result[o + 1] = enc(ny); result[o + 2] = enc(nz); result[o + 3] = Math.round(a / n);
  }
  return result;
}

/** A candidate's maps reduced to the reference's size, packed like the reference: surface (colour, height) and detail (normal, roughness). */
export function candidateImages(maps: MaterialMaps, size: number): { surface: Uint8Array; detail: Uint8Array } {
  if (maps.size % size !== 0) throw new Error(`a ${maps.size}² material does not reduce to the reference's ${size}²`);
  const count = maps.size * maps.size, surface = new Uint8Array(count * 4), detail = new Uint8Array(count * 4);
  for (let i = 0; i < count; i += 1) {
    const o = i * 4;
    surface[o] = maps.baseColor[o]!; surface[o + 1] = maps.baseColor[o + 1]!; surface[o + 2] = maps.baseColor[o + 2]!; surface[o + 3] = maps.height[o]!;
    detail[o] = maps.normal[o]!; detail[o + 1] = maps.normal[o + 1]!; detail[o + 2] = maps.normal[o + 2]!; detail[o + 3] = maps.roughness[o]!;
  }
  const factor = maps.size / size;
  return factor === 1 ? { surface, detail } : { surface: reduceColour(surface, maps.size, factor), detail: reduceNormal(detail, maps.size, factor) };
}

// --- metrics ------------------------------------------------------------------------------------------------------------

/** Detail energy per octave of a periodic square field, averaged over `region` (Haar box pyramid, nearest upsampling). */
function bandEnergies(field: Float64Array, size: number, region: FitRegion): number[] {
  const energies: number[] = [];
  let level = field, s = size;
  for (let k = 0; k < BAND_OCTAVES && s >= 2; k += 1) {
    const half = s / 2, coarse = new Float64Array(half * half);
    for (let y = 0; y < half; y += 1) for (let x = 0; x < half; x += 1) {
      coarse[y * half + x] = (level[2 * y * s + 2 * x]! + level[2 * y * s + 2 * x + 1]! + level[(2 * y + 1) * s + 2 * x]! + level[(2 * y + 1) * s + 2 * x + 1]!) / 4;
    }
    const x0 = Math.floor(region.x / 2 ** k), y0 = Math.floor(region.y / 2 ** k);
    const x1 = Math.max(x0 + 1, Math.floor((region.x + region.width) / 2 ** k)), y1 = Math.max(y0 + 1, Math.floor((region.y + region.height) / 2 ** k));
    let sum = 0;
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) { const d = level[y * s + x]! - coarse[(y >> 1) * half + (x >> 1)]!; sum += d * d; }
    energies.push(sum / ((x1 - x0) * (y1 - y0)));
    level = coarse; s = half;
  }
  return energies;
}

function checkRegion(size: number, r: FitRegion) {
  if (![r.x, r.y, r.width, r.height].every((v) => Number.isInteger(v)) || r.width < 2 || r.height < 2 || r.x < 0 || r.y < 0 || r.x + r.width > size || r.y + r.height > size) {
    throw new Error(`region ${JSON.stringify(r)} is not inside the ${size}² tile`);
  }
}

/** Measures a packed surface/detail pair (the reference, or a candidate reduced by `candidateImages`) over a region. */
export function regionStats(surface: Uint8Array, detail: Uint8Array, size: number, region: FitRegion): RegionStats {
  checkRegion(size, region);
  const count = size * size, lum = new Float64Array(count), height = new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    const o = i * 4;
    lum[i] = .2126 * linearOfByte(surface[o]!) + .7152 * linearOfByte(surface[o + 1]!) + .0722 * linearOfByte(surface[o + 2]!);
    height[i] = surface[o + 3]! / 255;
  }
  const lin = [0, 0, 0], srgb = [0, 0, 0];
  let sumY = 0, sumY2 = 0, tilt = 0, rough = 0, gx = 0, gy = 0;
  const n = region.width * region.height;
  for (let y = region.y; y < region.y + region.height; y += 1) for (let x = region.x; x < region.x + region.width; x += 1) {
    const i = y * size + x, o = i * 4;
    for (let c = 0; c < 3; c += 1) { lin[c] = lin[c]! + linearOfByte(surface[o + c]!); srgb[c] = srgb[c]! + surface[o + c]!; }
    sumY += lum[i]!; sumY2 += lum[i]! * lum[i]!;
    const vx = detail[o]! / 127.5 - 1, vy = detail[o + 1]! / 127.5 - 1, vz = detail[o + 2]! / 127.5 - 1;
    tilt += 1 - vz / (Math.sqrt(vx * vx + vy * vy + vz * vz) || 1);
    rough += detail[o + 3]! / 255;
    const dx = lum[y * size + (x + 1) % size]! - lum[i]!, dy = lum[((y + 1) % size) * size + x]! - lum[i]!;
    gx += dx * dx; gy += dy * dy;
  }
  const meanY = sumY / n, variance = Math.max(0, sumY2 / n - meanY * meanY);
  // Chromaticity around the mean colour: each channel over its own mean, then (r, g) of that, mean-centred.
  let sr = 0, sg = 0, srr = 0, srg = 0, sgg = 0;
  for (let y = region.y; y < region.y + region.height; y += 1) for (let x = region.x; x < region.x + region.width; x += 1) {
    const o = (y * size + x) * 4;
    const r = linearOfByte(surface[o]!) / Math.max(lin[0]! / n, 1e-9), g = linearOfByte(surface[o + 1]!) / Math.max(lin[1]! / n, 1e-9), b = linearOfByte(surface[o + 2]!) / Math.max(lin[2]! / n, 1e-9);
    const sum = r + g + b, cr = sum > 0 ? r / sum : 1 / 3, cg = sum > 0 ? g / sum : 1 / 3;
    sr += cr; sg += cg; srr += cr * cr; srg += cr * cg; sgg += cg * cg;
  }
  const vr = Math.max(0, srr / n - (sr / n) ** 2), vg = Math.max(0, sgg / n - (sg / n) ** 2), cov = srg / n - (sr / n) * (sg / n);
  const tone = new Array<number>(TONE_BINS).fill(0);
  for (let y = region.y; y < region.y + region.height; y += 1) for (let x = region.x; x < region.x + region.width; x += 1) {
    const bin = meanY > 0 ? Math.min(TONE_BINS - 1, Math.floor(lum[y * size + x]! / meanY / TONE_BIN_WIDTH)) : 0;
    tone[bin] = tone[bin]! + 1;
  }
  const meanLinear = lin.map((v) => v / n) as [number, number, number];
  const bands = bandEnergies(lum, size, region).map((e) => (meanY > 0 ? Math.sqrt(e) / meanY : 0));
  const reliefEnergy = bandEnergies(height, size, region), reliefSum = reliefEnergy.reduce((a, b) => a + b, 0);
  return {
    meanLinear: meanLinear.map(round6) as [number, number, number],
    meanHex: `#${meanLinear.map((v) => hex2(srgbByteOfLinear(v))).join("")}`,
    meanSrgb: srgb.map((v) => round6(v / n)) as [number, number, number],
    contrast: round6(meanY > 0 ? Math.sqrt(variance) / meanY : 0),
    tone: tone.map((v) => round6(v / n)),
    chroma: [round6(Math.sqrt(vr)), round6(Math.sqrt(vg)), round6(vr > 0 && vg > 0 ? cov / Math.sqrt(vr * vg) : 0)],
    bands: bands.map(round6),
    relief: reliefEnergy.map((e) => round6(reliefSum > 0 ? e / reliefSum : 0)),
    tilt: round6(tilt / n),
    roughness: round6(rough / n),
    anisotropy: round6(gy > 0 ? gx / gy : 1),
  };
}

/** Each metric's distance of `candidate` from `reference`, and the weighted sums. */
export function fitDistances(candidate: RegionStats, reference: RegionStats, weights: FitWeights = DEFAULT_FIT_WEIGHTS): FitDistances {
  let colour = 0;
  for (let c = 0; c < 3; c += 1) colour = Math.max(colour, Math.abs(candidate.meanLinear[c]! - reference.meanLinear[c]!) / Math.max(reference.meanLinear[c]!, 1e-6));
  let emd = 0, cdf = 0;
  for (let b = 0; b < TONE_BINS; b += 1) { cdf += candidate.tone[b]! - reference.tone[b]!; emd += Math.abs(cdf) * TONE_BIN_WIDTH; }
  const tone = emd + Math.abs(candidate.contrast - reference.contrast);
  const covariance = (s: RegionStats) => [s.chroma[0] * s.chroma[0], s.chroma[2] * s.chroma[0] * s.chroma[1], s.chroma[1] * s.chroma[1]];
  const cc = covariance(candidate), rc = covariance(reference);
  const frob = (m: number[]) => Math.sqrt(m[0]! * m[0]! + 2 * m[1]! * m[1]! + m[2]! * m[2]!);
  const chroma = frob(cc.map((v, i) => v - rc[i]!)) / Math.max(frob(rc), 1e-12);
  let bandDiff = 0, bandRef = 0, relief = 0;
  for (let k = 0; k < reference.bands.length; k += 1) {
    bandDiff += Math.abs(candidate.bands[k]! - reference.bands[k]!); bandRef += reference.bands[k]!;
    relief += Math.abs(candidate.relief[k]! - reference.relief[k]!) / 2;
  }
  const bands = bandRef > 0 ? bandDiff / bandRef : 0;
  const tilt = Math.abs(candidate.tilt - reference.tilt) / Math.max(reference.tilt, 1e-6);
  const roughness = Math.abs(candidate.roughness - reference.roughness);
  const structure = weights.tone * tone + weights.chroma * chroma + weights.bands * bands + weights.relief * relief;
  const total = structure + weights.colour * colour + weights.tilt * tilt + weights.roughness * roughness;
  return { colour: round6(colour), tone: round6(tone), chroma: round6(chroma), bands: round6(bands), relief: round6(relief), tilt: round6(tilt), roughness: round6(roughness), structure: round6(structure), total: round6(total) };
}

/** The reference's statistics over both regions. */
export function referenceStats(reference: FitReference): Record<FitRegionName, RegionStats> {
  return {
    train: regionStats(reference.surface, reference.detail, reference.size, reference.regions.train),
    heldOut: regionStats(reference.surface, reference.detail, reference.size, reference.regions.heldOut),
  };
}

/** Measures a preset against the reference over both regions. */
export function measureCandidate(preset: MaterialPreset, reference: FitReference, refStats = referenceStats(reference), weights: FitWeights = DEFAULT_FIT_WEIGHTS) {
  return measureMaps(generateMaterial(preset), reference, refStats, weights);
}
/** Measures already generated maps (the Studio's candidate) against the reference over both regions. */
export function measureMaps(maps: MaterialMaps, reference: FitReference, refStats = referenceStats(reference), weights: FitWeights = DEFAULT_FIT_WEIGHTS) {
  const { surface, detail } = candidateImages(maps, reference.size);
  const out = {} as Record<FitRegionName, { stats: RegionStats; distances: FitDistances }>;
  for (const region of ["train", "heldOut"] as const) {
    const stats = regionStats(surface, detail, reference.size, reference.regions[region]);
    out[region] = { stats, distances: fitDistances(stats, refStats[region], weights) };
  }
  return out;
}

// --- the fit specification ----------------------------------------------------------------------------------------------

/** A searched generator parameter and the bounds the search keeps it in (inside the family's own range, on its step). */
export interface FitParamBounds { min: number; max: number }
export interface FitSpec {
  schema: typeof PROCEDURAL_MATERIAL_FIT_SCHEMA;
  /** The fitted preset's id; the report is `<id>.report.json`. */
  id: string;
  label: string;
  /** The reference descriptor, relative to the spec, and the SHA-256 of its bytes. */
  reference: { file: string; sha256: string };
  /** The library preset to start from and its pinned effective SHA-256 (#878); the fitted preset extends it. */
  start: { id: string; sha256: string };
  /** The fitted preset's size (a multiple of the reference's); its tile is the reference's metres per tile. */
  size: number;
  /** Numeric generator parameters the structure stage searches, with bounds. */
  params: Record<string, FitParamBounds>;
  /** Evaluation budgets per stage (each evaluation generates one candidate at `size`). */
  budget: { structure: number; seeds: number; colour: number; normal: number };
  weights: FitWeights;
  /** The manual tuning compared with: a library preset id, and what tuning it cost (recorded by the person who tuned it). */
  manual: { id: string; iterations: number; minutes: number; note: string };
}

const SPEC_KEYS = ["schema", "id", "label", "reference", "start", "size", "params", "budget", "weights", "manual"];
const ID = /^[a-z0-9][a-z0-9.-]{0,63}$/, SHA256 = /^[0-9a-f]{64}$/;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
function exactKeys(value: unknown, keys: readonly string[], where: string): Record<string, unknown> {
  if (!isObject(value)) throw new Error(`${where} is a JSON object`);
  for (const k of Object.keys(value)) if (!keys.includes(k)) throw new Error(`${where} has unknown field ${k}`);
  for (const k of keys) if (!(k in value)) throw new Error(`${where} is missing ${k}`);
  return value;
}
const wholeIn = (v: unknown, min: number, max: number, where: string) => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new Error(`${where} is a whole number ${min}–${max}`);
  return v;
};
const finiteIn = (v: unknown, min: number, max: number, where: string) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) throw new Error(`${where} is a number ${min}–${max}`);
  return v;
};

/** Validates a fit specification against the start preset's family; unknown fields, bounds outside the family's and empty searches fail. */
export function normalizeFitSpec(raw: unknown, start: MaterialPreset): FitSpec {
  const v = exactKeys(raw, SPEC_KEYS, "fit spec");
  if (v.schema !== PROCEDURAL_MATERIAL_FIT_SCHEMA) throw new Error(`fit spec schema must be ${PROCEDURAL_MATERIAL_FIT_SCHEMA}`);
  if (typeof v.id !== "string" || !ID.test(v.id)) throw new Error("fit spec id is a lowercase token of letters, digits, dots and dashes");
  if (typeof v.label !== "string" || v.label.length > 120) throw new Error("fit spec label is a string of at most 120 characters");
  const reference = exactKeys(v.reference, ["file", "sha256"], "fit spec reference");
  if (typeof reference.file !== "string" || !/^[A-Za-z0-9._/-]+$/.test(reference.file) || reference.file.split("/").includes("..") || reference.file.startsWith("/")) {
    throw new Error("fit spec reference.file is a portable relative path without ..");
  }
  if (typeof reference.sha256 !== "string" || !SHA256.test(reference.sha256)) throw new Error("fit spec reference.sha256 is a lowercase SHA-256");
  const startPin = exactKeys(v.start, ["id", "sha256"], "fit spec start");
  if (startPin.id !== start.id) throw new Error(`fit spec starts from ${String(startPin.id)}, not ${start.id}`);
  if (typeof startPin.sha256 !== "string" || !SHA256.test(startPin.sha256)) throw new Error("fit spec start.sha256 is a lowercase SHA-256");
  const size = v.size;
  if (typeof size !== "number" || ![128, 256, 512, 1024, 2048].includes(size)) throw new Error("fit spec size is a material size");
  const family = MATERIAL_FAMILY_SPECS[start.family];
  if (!isObject(v.params) || !Object.keys(v.params).length) throw new Error("fit spec params name at least one generator parameter");
  const params: Record<string, FitParamBounds> = {};
  for (const [key, bounds] of Object.entries(v.params)) {
    const spec = family.params.find((p) => p.key === key);
    if (!spec || spec.kind !== "number") throw new Error(`${start.family} has no numeric parameter ${key}`);
    if (["normalStrength", "roughness"].includes(key)) throw new Error(`${key} has its own stage; do not search it in params`);
    const b = exactKeys(bounds, ["min", "max"], `fit spec params.${key}`);
    const min = finiteIn(b.min, spec.min, spec.max, `params.${key}.min`), max = finiteIn(b.max, spec.min, spec.max, `params.${key}.max`);
    if (max <= min) throw new Error(`params.${key}: max must exceed min`);
    params[key] = { min, max };
  }
  const budget = exactKeys(v.budget, ["structure", "seeds", "colour", "normal"], "fit spec budget");
  const weights = exactKeys(v.weights, ["tone", "chroma", "bands", "relief", "colour", "tilt", "roughness"], "fit spec weights");
  const manual = exactKeys(v.manual, ["id", "iterations", "minutes", "note"], "fit spec manual");
  if (typeof manual.id !== "string" || !ID.test(manual.id)) throw new Error("fit spec manual.id is a preset id");
  if (typeof manual.note !== "string" || manual.note.length > 400) throw new Error("fit spec manual.note is a string of at most 400 characters");
  return {
    schema: PROCEDURAL_MATERIAL_FIT_SCHEMA, id: v.id, label: v.label, reference: { file: reference.file, sha256: reference.sha256 }, start: { id: start.id, sha256: startPin.sha256 }, size,
    params,
    budget: { structure: wholeIn(budget.structure, 0, 1000, "budget.structure"), seeds: wholeIn(budget.seeds, 1, 16, "budget.seeds"), colour: wholeIn(budget.colour, 0, 8, "budget.colour"), normal: wholeIn(budget.normal, 0, 16, "budget.normal") },
    weights: Object.fromEntries(Object.entries(weights).map(([k, w]) => [k, finiteIn(w, 0, 10, `weights.${k}`)])) as unknown as FitWeights,
    manual: { id: manual.id, iterations: wholeIn(manual.iterations, 0, 1000, "manual.iterations"), minutes: finiteIn(manual.minutes, 0, 10000, "manual.minutes"), note: manual.note },
  };
}

// --- the search ---------------------------------------------------------------------------------------------------------

export type FitStage = "start" | "structure" | "seeds" | "colour" | "normal" | "final";
export interface FitTraceEntry { evaluation: number; stage: FitStage; change: Record<string, ParamValue>; score: number; accepted: boolean }

export interface FitResult {
  /** The fitted effective preset (the start's values with the fit's seed, size, tile and parameters). */
  preset: MaterialPreset;
  trace: FitTraceEntry[];
  /** Evaluations per stage: each generated one candidate. Repeats of an already measured candidate are cache hits. */
  evaluations: Record<Exclude<FitStage, "final">, number> & { total: number; cacheHits: number };
  /** The structure score of each seed tried, in order (the seed noise floor of the structure metrics). */
  seeds: { seed: number; structure: number }[];
}

const snap = (value: number, min: number, max: number, step: number) => {
  const k = Math.round((Math.min(max, Math.max(min, value)) - min) / step);
  return Math.round((min + k * step) * 1e6) / 1e6;
};
const toHex = (rgb: readonly number[]) => `#${rgb.map((v) => hex2(Math.min(255, Math.max(0, Math.round(v))))).join("")}`;
const hexBytes = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/**
 * Fits `start` to the reference's training region in stages, each within its budget:
 *
 * 1. structure: a coordinate pattern search over `spec.params` (try +step, then −step, per parameter in name order;
 *    take the first that lowers the structure score; when a full sweep finds nothing, halve every step down to the
 *    parameter's own step; stop at the smallest steps or the budget);
 * 2. seeds: the structure score of `budget.seeds` seeds derived from the start's (variant seeds of group `fit`), keeping
 *    the lowest (ties keep the earlier);
 * 3. colour: multiplicative corrections of the colour towards the reference's mean sRGB bytes, keeping the best;
 * 4. normal: bisection of the normal strength towards the reference's mean tilt;
 * 5. roughness is the reference's mean, on the parameter's step (the generator's roughness is a mean).
 *
 * Everything is deterministic: the same start, reference and spec give the same preset.
 */
export function fitPreset(start: MaterialPreset, reference: FitReference, spec: FitSpec, onEvaluation?: (entry: FitTraceEntry) => void): FitResult {
  const family = MATERIAL_FAMILY_SPECS[start.family];
  const numeric = (key: string) => {
    const p = family.params.find((q) => q.key === key);
    if (!p || p.kind !== "number") throw new Error(`${start.family} has no numeric parameter ${key}`);
    return p;
  };
  const refStats = referenceStats(reference).train;
  const trace: FitTraceEntry[] = [];
  const evaluations = { start: 0, structure: 0, seeds: 0, colour: 0, normal: 0, total: 0, cacheHits: 0 };
  const cache = new Map<string, { stats: RegionStats; distances: FitDistances }>();
  const evaluate = (preset: MaterialPreset, stage: Exclude<FitStage, "final">, change: Record<string, ParamValue>) => {
    const key = JSON.stringify([preset.seed, preset.params]);
    let hit = cache.get(key);
    if (hit) evaluations.cacheHits += 1;
    else {
      const { surface, detail } = candidateImages(generateMaterial(preset), reference.size);
      const stats = regionStats(surface, detail, reference.size, reference.regions.train);
      hit = { stats, distances: fitDistances(stats, refStats, spec.weights) };
      cache.set(key, hit);
      evaluations[stage] += 1; evaluations.total += 1;
    }
    return { ...hit, record: (score: number, accepted: boolean) => { const entry = { evaluation: evaluations.total, stage, change, score, accepted }; trace.push(entry); onEvaluation?.(entry); } };
  };
  const withParams = (base: MaterialPreset, params: Record<string, ParamValue>, seed = base.seed) => normalizeMaterialPreset({ ...base, seed, params: { ...base.params, ...params } });

  let current = normalizeMaterialPreset({ ...start, id: spec.id, label: spec.label, size: spec.size, metresPerTile: reference.metresPerTile });
  // 1. structure, from the start's values (inside the bounds) on the reference's tile
  const keys = Object.keys(spec.params).sort();
  const steps: Record<string, number> = {};
  for (const key of keys) {
    const p = numeric(key), b = spec.params[key]!;
    steps[key] = Math.max(p.step, snap((b.max - b.min) / 4, 0, b.max - b.min, p.step));
    current = withParams(current, { [key]: snap(current.params[key] as number, b.min, b.max, p.step) });
  }
  const first = evaluate(current, "start", {});
  let best = first.distances.structure;
  first.record(best, true);
  let used = 0;
  search: while (used < spec.budget.structure) {
    let improved = false;
    for (const key of keys) {
      const p = numeric(key), b = spec.params[key]!, value = current.params[key] as number;
      for (const dir of [1, -1]) {
        const next = snap(value + dir * steps[key]!, b.min, b.max, p.step);
        if (next === value) continue;
        if (used >= spec.budget.structure) break search;
        const candidate = withParams(current, { [key]: next });
        const before = evaluations.total, result = evaluate(candidate, "structure", { [key]: next });
        if (evaluations.total > before) used += 1;
        const accepted = result.distances.structure < best;
        result.record(result.distances.structure, accepted);
        if (accepted) { current = candidate; best = result.distances.structure; improved = true; break; }
      }
    }
    if (!improved) {
      if (keys.every((k) => steps[k] === numeric(k).step)) break;
      for (const k of keys) steps[k] = Math.max(numeric(k).step, snap(steps[k]! / 2, 0, spec.params[k]!.max - spec.params[k]!.min, numeric(k).step));
    }
  }

  // 2. seeds
  const seeds: { seed: number; structure: number }[] = [];
  let bestSeed = current.seed;
  // Seed 0 of the variants is the current seed itself (a cache hit), so the list starts with the searched candidate.
  for (let k = 0; k < spec.budget.seeds; k += 1) {
    const seed = variantSeed(current.seed, "fit", k);
    const result = evaluate(withParams(current, {}, seed), "seeds", { seed });
    seeds.push({ seed, structure: result.distances.structure });
    const accepted = result.distances.structure < best;
    if (accepted) { best = result.distances.structure; bestSeed = seed; }
    result.record(result.distances.structure, accepted);
  }
  current = withParams(current, {}, bestSeed);

  // 3. colour
  let colourBest = evaluate(current, "colour", {});
  for (let k = 0; k < spec.budget.colour; k += 1) {
    const now = hexBytes(current.params.colour as string);
    const next = toHex(now.map((v, c) => v * refStats.meanSrgb[c]! / Math.max(colourBest.stats.meanSrgb[c]!, 1e-6)));
    if (next === current.params.colour) break;
    const candidate = withParams(current, { colour: next });
    const result = evaluate(candidate, "colour", { colour: next });
    const accepted = result.distances.colour < colourBest.distances.colour;
    result.record(result.distances.colour, accepted);
    if (!accepted) break;
    current = candidate; colourBest = result;
  }

  // 4. normal strength: the tilt grows with it, so bisect on its step.
  const ns = numeric("normalStrength");
  let lo = ns.min, hi = ns.max;
  let tiltBest = { preset: current, distance: evaluate(current, "normal", {}).distances.tilt };
  for (let k = 0; k < spec.budget.normal && hi - lo > ns.step; k += 1) {
    const mid = snap((lo + hi) / 2, ns.min, ns.max, ns.step);
    const candidate = withParams(current, { normalStrength: mid });
    const result = evaluate(candidate, "normal", { normalStrength: mid });
    const accepted = result.distances.tilt < tiltBest.distance;
    result.record(result.distances.tilt, accepted);
    if (accepted) tiltBest = { preset: candidate, distance: result.distances.tilt };
    if (result.stats.tilt < refStats.tilt) lo = mid; else hi = mid;
  }
  current = tiltBest.preset;

  // 5. roughness
  const rp = numeric("roughness");
  current = withParams(current, { roughness: snap(refStats.roughness, rp.min, rp.max, rp.step) });
  return { preset: current, trace, evaluations, seeds };
}

// --- the reference descriptor -------------------------------------------------------------------------------------------

/** A reference image the descriptor pins: a portable file name beside it, its SHA-256 and byte length. */
export interface FitReferenceImage { file: string; sha256: string; byteLength: number; channels: string }
/** `<id>.json` beside the reference images (scripts/build-material-fit-reference.ts writes both). */
export interface FitReferenceDescriptor {
  schema: typeof PROCEDURAL_MATERIAL_FIT_REFERENCE_SCHEMA;
  id: string;
  label: string;
  metresPerTile: number;
  size: number;
  surface: FitReferenceImage;
  detail: FitReferenceImage;
  regions: Record<FitRegionName, FitRegion>;
  provenance: { sources: { map: string; id: string; sha256: string; byteLength: number; spdx: string; evidenceUrl: string; author?: string }[]; decoder: string; sourceSize: number; method: string };
}

/** Validates a reference descriptor; the images are checked against it when they are read. */
export function normalizeFitReferenceDescriptor(raw: unknown): FitReferenceDescriptor {
  const v = exactKeys(raw, ["schema", "id", "label", "metresPerTile", "size", "surface", "detail", "regions", "provenance"], "fit reference");
  if (v.schema !== PROCEDURAL_MATERIAL_FIT_REFERENCE_SCHEMA) throw new Error(`fit reference schema must be ${PROCEDURAL_MATERIAL_FIT_REFERENCE_SCHEMA}`);
  if (typeof v.id !== "string" || !ID.test(v.id)) throw new Error("fit reference id is a lowercase token");
  if (typeof v.label !== "string") throw new Error("fit reference label is a string");
  const metresPerTile = finiteIn(v.metresPerTile, .01, 64, "fit reference metresPerTile");
  const size = v.size;
  if (typeof size !== "number" || ![64, 128, 256, 512].includes(size)) throw new Error("fit reference size is 64, 128, 256 or 512");
  const image = (value: unknown, where: string): FitReferenceImage => {
    const i = exactKeys(value, ["file", "sha256", "byteLength", "channels"], where);
    if (typeof i.file !== "string" || !/^[A-Za-z0-9._-]+$/.test(i.file)) throw new Error(`${where}.file is a file name beside the descriptor`);
    if (typeof i.sha256 !== "string" || !SHA256.test(i.sha256)) throw new Error(`${where}.sha256 is a lowercase SHA-256`);
    return { file: i.file, sha256: i.sha256, byteLength: wholeIn(i.byteLength, 1, 1 << 28, `${where}.byteLength`), channels: String(i.channels) };
  };
  const regions = exactKeys(v.regions, ["train", "heldOut"], "fit reference regions");
  const region = (value: unknown, where: string): FitRegion => {
    const r = exactKeys(value, ["x", "y", "width", "height"], where);
    const out = { x: wholeIn(r.x, 0, size, `${where}.x`), y: wholeIn(r.y, 0, size, `${where}.y`), width: wholeIn(r.width, 2, size, `${where}.width`), height: wholeIn(r.height, 2, size, `${where}.height`) };
    checkRegion(size, out);
    return out;
  };
  if (!isObject(v.provenance) || !Array.isArray(v.provenance.sources) || !v.provenance.sources.length) throw new Error("fit reference provenance lists its sources");
  return {
    schema: PROCEDURAL_MATERIAL_FIT_REFERENCE_SCHEMA, id: v.id, label: v.label, metresPerTile, size,
    surface: image(v.surface, "fit reference surface"), detail: image(v.detail, "fit reference detail"),
    regions: { train: region(regions.train, "regions.train"), heldOut: region(regions.heldOut, "regions.heldOut") },
    provenance: v.provenance as FitReferenceDescriptor["provenance"],
  };
}

/** The fit reference of a descriptor and its two decoded images (each `size`² RGBA8). */
export function fitReferenceOf(descriptor: FitReferenceDescriptor, surface: Uint8Array, detail: Uint8Array): FitReference {
  const bytes = descriptor.size * descriptor.size * 4;
  if (surface.length !== bytes || detail.length !== bytes) throw new Error(`fit reference ${descriptor.id}'s images are not ${descriptor.size}² RGBA8`);
  return { id: descriptor.id, label: descriptor.label, metresPerTile: descriptor.metresPerTile, size: descriptor.size, surface, detail, regions: descriptor.regions };
}
