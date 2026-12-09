// Style conformance against a game's art direction (#994, docs/style-conformance.md): pure measures and scores. The
// script (scripts/style-conformance.ts) reads the bundles, decodes each albedo once at a small mip level and hands
// the pixels here; every threshold comes from one data file (src/style-conformance-greyhaven.json for Greyhaven).
import thresholdsJson from "./style-conformance-greyhaven.json" with { type: "json" };
import { IMPOSTOR_MAX_TRIANGLES, LOD_IRREDUCIBLE_TRIANGLES } from "./kit-lod-policy.js";

export const STYLE_CONFORMANCE_SCHEMA = "style-conformance-v1";
export type StyleThresholds = typeof thresholdsJson;
export const GREYHAVEN_STYLE: StyleThresholds = thresholdsJson;

export type RoleParams = { swatches: string[]; chromaMax: number; shareAllowed: number; lightness: number[]; lumaNoise: number; chromaNoise: number; detailShare: number; hueTolerance?: number };
export type ClassParams = { triangles: number | null; levels: number; normals: string[]; defaultRole: string; exemptPalette?: boolean; ownRole?: boolean };
export const CRITERIA = ["palette", "noise", "triangles", "textures", "lod", "normals"] as const;
export type Criterion = (typeof CRITERIA)[number];

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const round = (value: number, digits = 3) => Number(value.toFixed(digits));

/** `#rrggbb` as sRGB in 0..1. */
export function hexRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.replace(/^#/, ""), 16);
  return [(value >> 16 & 255) / 255, (value >> 8 & 255) / 255, (value & 255) / 255];
}

const linear = (c: number) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
/** Linear to sRGB-encoded, clamped to 0..1. */
export const encodeSrgb = (l: number) => { const c = clamp01(l); return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055; };
const SRGB_TO_LINEAR = Float64Array.from({ length: 256 }, (_, byte) => linear(byte / 255));
/** OKLab (Björn Ottosson) of an sRGB colour in 0..1. */
export function oklab(r: number, g: number, b: number): [number, number, number] {
  const lr = linear(r), lg = linear(g), lb = linear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

/** OKLCh of an sRGB colour in 0..1: perceptual lightness, chroma and hue in degrees. */
export function oklch(r: number, g: number, b: number): [number, number, number] {
  const [l, a, bb] = oklab(r, g, b);
  return [l, Math.hypot(a, bb), (Math.atan2(bb, a) * 180 / Math.PI + 360) % 360];
}

/** Width of one chroma bin. */
export const CHROMA_BIN = 0.004;

/**
 * Role-independent measures of one albedo (texture times factor and vertex colour), from which every role is scored:
 * OKLCh lightness, chroma and hue, the perceptual counterparts of value, saturation and hue (HSV saturation is
 * unstable on dark texels, which read as neutral however their channels differ).
 */
export type AlbedoMeasure = {
  /** Total weight measured: the surface (UV-mapped area) the texels or colours cover, or the texel count without one. */
  texels: number;
  /** Weight by floor(chroma / CHROMA_BIN), 101 bins (the last holds everything above). */
  chroma: number[];
  /** Weight by whole hue degree, only colours of at least `hueMinChroma`. */
  hue: number[];
  meanLightness: number;
  meanRgb: [number, number, number];
  /** Share of the weight darker than lightness `black` or brighter than `white`. */
  extremeShare: number;
  /** RMS of OKLab lightness minus its box blur, over the used texels. */
  lumaNoise: number;
  /** Standard deviation of OKLab lightness over the used texels: the texture's contrast. */
  contrast: number;
  /** Share of that lightness variance above the blur's band (lumaNoise² / contrast²): fine detail against large shapes. */
  detailShare: number;
  /** RMS OKLab a/b distance of each used texel from its box blur. */
  chromaNoise: number;
};

export type ColourOptions = { hueMinChroma: number; black: number; white: number };
/** `factor` is the material's linear base colour factor; `weights` and `tint` come from `uvTexelWeights`. */
export type AlbedoOptions = ColourOptions & { masked: boolean; alphaCutoff: number; factor: readonly number[]; blurRadius: number; weights?: Float64Array; tint?: Float64Array };

/** Accumulates weighted sRGB colours into an AlbedoMeasure (noise left at 0). */
function colourMeasure(options: ColourOptions) {
  const chroma = new Array<number>(101).fill(0), hue = new Array<number>(360).fill(0);
  let total = 0, lightnessSum = 0, extremes = 0, sr = 0, sg = 0, sb = 0;
  return {
    add(r: number, g: number, b: number, weight: number) {
      if (!(weight > 0)) return;
      const [l, c, h] = oklch(r, g, b);
      total += weight;
      chroma[Math.min(100, Math.floor(c / CHROMA_BIN))]! += weight;
      if (c >= options.hueMinChroma) hue[Math.floor(h) % 360]! += weight;
      lightnessSum += l * weight;
      if (l < options.black || l > options.white) extremes += weight;
      sr += r * weight; sg += g * weight; sb += b * weight;
    },
    finish(): AlbedoMeasure {
      if (!total) return { texels: 0, chroma, hue, meanLightness: 0, meanRgb: [0, 0, 0], extremeShare: 0, lumaNoise: 0, chromaNoise: 0, contrast: 0, detailShare: 0 };
      return { texels: total, chroma, hue, meanLightness: lightnessSum / total, meanRgb: [sr / total, sg / total, sb / total], extremeShare: extremes / total, lumaNoise: 0, chromaNoise: 0, contrast: 0, detailShare: 0 };
    },
  };
}

/** Share of a measure's weight in the chroma bins wholly above `chromaMax`. */
export function chromaShareAbove(measure: AlbedoMeasure, chromaMax: number): number {
  return measure.texels ? measure.chroma.slice(Math.ceil(chromaMax / CHROMA_BIN)).reduce((sum, weight) => sum + weight, 0) / measure.texels : 0;
}

/** Wrapping separable box blur of a `width` x `height` channel. */
function boxBlur(channel: Float64Array, width: number, height: number, radius: number): Float64Array {
  const span = 2 * radius + 1, tmp = new Float64Array(channel.length), out = new Float64Array(channel.length);
  const wrap = (value: number, size: number) => ((value % size) + size) % size;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let d = -radius; d <= radius; d++) sum += channel[y * width + wrap(x + d, width)]!;
    tmp[y * width + x] = sum / span;
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let d = -radius; d <= radius; d++) sum += tmp[wrap(y + d, height) * width + x]!;
    out[y * width + x] = sum / span;
  }
  return out;
}

/**
 * Measures an RGBA8 albedo (row-major, sRGB) times the material's factor. `weights` (one per texel, from
 * `uvTexelWeights`) restricts it to the texels the mesh uses, weighted by the surface they cover, so atlas padding
 * and unused swatches do not count; without it every texel weighs 1. A cut-out material (`masked`) counts only
 * texels whose alpha times the factor's is at least `alphaCutoff`. Noise is unweighted over the used texels whose
 * whole blur window is used, after unused texels are filled with the mean so card and island edges do not read as
 * noise.
 */
export function measureAlbedo(image: { width: number; height: number; rgba: Uint8Array }, options: AlbedoOptions): AlbedoMeasure {
  const { width, height, rgba } = image, n = width * height;
  const [fr = 1, fg = 1, fb = 1, fa = 1] = options.factor;
  const used = new Uint8Array(n);
  const r = new Float64Array(n), g = new Float64Array(n), b = new Float64Array(n);
  const colours = colourMeasure(options);
  for (let i = 0; i < n; i++) {
    // glTF multiplies in linear: the sRGB texel, the linear factor and the linear vertex colour (tint / weight).
    const w = options.weights?.[i] ?? 0, tint = (c: number) => options.tint && w > 0 ? options.tint[i * 3 + c]! / w : 1;
    r[i] = encodeSrgb(SRGB_TO_LINEAR[rgba[i * 4]!]! * fr * tint(0)); g[i] = encodeSrgb(SRGB_TO_LINEAR[rgba[i * 4 + 1]!]! * fg * tint(1)); b[i] = encodeSrgb(SRGB_TO_LINEAR[rgba[i * 4 + 2]!]! * fb * tint(2));
    const weight = options.weights ? options.weights[i]! : 1;
    if (!(weight > 0) || (options.masked && rgba[i * 4 + 3]! / 255 * fa < options.alphaCutoff)) continue;
    used[i] = 1;
    colours.add(r[i]!, g[i]!, b[i]!, weight);
  }
  const measure = colours.finish();
  if (!measure.texels) return measure;
  const mean = measure.meanRgb;
  const luma = new Float64Array(n), ca = new Float64Array(n), cb = new Float64Array(n), mask = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const [cr, cg, cbl] = used[i] ? [r[i]!, g[i]!, b[i]!] : mean;
    const lab = oklab(cr, cg, cbl);
    luma[i] = lab[0]; ca[i] = lab[1]; cb[i] = lab[2]; mask[i] = used[i]!;
  }
  const [bl, ba, bb, bm] = [luma, ca, cb, mask].map((channel) => boxBlur(channel, width, height, options.blurRadius));
  let lumaSum = 0, chromaSum = 0, counted = 0, lightSum = 0, lightSquares = 0;
  for (let i = 0; i < n; i++) {
    if (!used[i] || bm![i]! < 1 - 1e-9) continue;
    lumaSum += (luma[i]! - bl![i]!) ** 2;
    chromaSum += (ca[i]! - ba![i]!) ** 2 + (cb[i]! - bb![i]!) ** 2;
    lightSum += luma[i]!; lightSquares += luma[i]! ** 2;
    counted++;
  }
  if (!counted) return measure;
  const contrast = Math.sqrt(Math.max(0, lightSquares / counted - (lightSum / counted) ** 2));
  return {
    ...measure, lumaNoise: Math.sqrt(lumaSum / counted), chromaNoise: Math.sqrt(chromaSum / counted), contrast,
    detailShare: contrast > 0 ? Math.min(1, lumaSum / counted / contrast ** 2) : 0,
  };
}

/** Weighted linear colours (an untextured material: its factor times each triangle's mean vertex colour) as a measure. */
export function measureColours(colours: { rgb: readonly number[]; weight: number }[], options: ColourOptions): AlbedoMeasure {
  const measure = colourMeasure(options);
  for (const { rgb, weight } of colours) measure.add(encodeSrgb(rgb[0]!), encodeSrgb(rgb[1]!), encodeSrgb(rgb[2]!), weight);
  return measure.finish();
}

/**
 * How much surface each texel of a `width` x `height` texture carries: every triangle's area (from `positions`,
 * xyz) is spread evenly over the texels whose centres its UVs cover (wrapping, as repeat sampling does), or put on
 * the texel under its UV centroid when it covers no centre. A triangle whose UVs span more than one repeat covers
 * every texel evenly. glTF UV (0, 0) is the image's top-left texel. With `colours` (linear vertex colours, `size`
 * 3 or 4 per vertex) `tint` sums each triangle's mean colour times the weight it adds, so tint / weight is the mean
 * vertex colour a texel is drawn with. Accumulates into `into` when given (several primitives on one texture).
 */
export function uvTexelWeights(
  positions: ArrayLike<number>, uvs: ArrayLike<number>, indices: ArrayLike<number> | null, width: number, height: number,
  colours?: { values: ArrayLike<number>; size: number } | null, into?: { weights: Float64Array; tint: Float64Array },
): { weights: Float64Array; tint: Float64Array } {
  const out = into ?? { weights: new Float64Array(width * height), tint: new Float64Array(width * height * 3) };
  const { weights, tint } = out;
  const count = indices ? indices.length : positions.length / 3;
  const at = (k: number) => indices ? indices[k]! : k;
  const wrap = (value: number, size: number) => ((value % size) + size) % size;
  const add = (index: number, weight: number, colour: number[]) => {
    weights[index] += weight;
    for (let c = 0; c < 3; c++) tint[index * 3 + c] += weight * colour[c]!;
  };
  for (let t = 0; t + 2 < count; t += 3) {
    const [i0, i1, i2] = [at(t), at(t + 1), at(t + 2)];
    const p = (i: number, c: number) => positions[i * 3 + c]!;
    const e1 = [0, 1, 2].map((c) => p(i1, c) - p(i0, c)), e2 = [0, 1, 2].map((c) => p(i2, c) - p(i0, c));
    const area = 0.5 * Math.hypot(e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!);
    if (!(area > 0)) continue;
    const colour = [0, 1, 2].map((c) => colours ? [i0, i1, i2].reduce((sum, i) => sum + colours.values[i * colours.size + c]!, 0) / 3 : 1);
    const xs = [i0, i1, i2].map((i) => uvs[i * 2]! * width), ys = [i0, i1, i2].map((i) => uvs[i * 2 + 1]! * height);
    const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    if (maxX - minX > width || maxY - minY > height) {
      for (let i = 0; i < weights.length; i++) add(i, area / weights.length, colour);
      continue;
    }
    const [x0, y0, x1, y1, x2, y2] = [xs[0]!, ys[0]!, xs[1]!, ys[1]!, xs[2]!, ys[2]!];
    const denom = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
    const covered: number[] = [];
    if (Math.abs(denom) > 1e-12) {
      for (let y = Math.ceil(minY - 0.5); y + 0.5 <= maxY; y++) for (let x = Math.ceil(minX - 0.5); x + 0.5 <= maxX; x++) {
        const cx = x + 0.5, cy = y + 0.5;
        const a = ((y1 - y2) * (cx - x2) + (x2 - x1) * (cy - y2)) / denom, b = ((y2 - y0) * (cx - x2) + (x0 - x2) * (cy - y2)) / denom;
        if (a >= 0 && b >= 0 && a + b <= 1) covered.push(wrap(y, height) * width + wrap(x, width));
      }
    }
    if (!covered.length) covered.push(wrap(Math.floor((y0 + y1 + y2) / 3), height) * width + wrap(Math.floor((x0 + x1 + x2) / 3), width));
    for (const index of covered) add(index, area / covered.length, colour);
  }
  return out;
}

/**
 * Box-averages RGBA8 by the smallest power-of-two factor that brings the longest edge to at most `maxEdge`, as a mip
 * chain would (for decoded PNGs; KTX2 textures are read at their own mip level instead).
 */
export function downsample(image: { width: number; height: number; rgba: Uint8Array }, maxEdge: number): { width: number; height: number; rgba: Uint8Array } {
  let factor = 1;
  while (Math.max(image.width, image.height) / factor > maxEdge && factor < Math.max(image.width, image.height)) factor *= 2;
  if (factor === 1) return image;
  const width = Math.max(1, Math.floor(image.width / factor)), height = Math.max(1, Math.floor(image.height / factor));
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) {
    let sum = 0, count = 0;
    for (let dy = 0; dy < factor; dy++) for (let dx = 0; dx < factor; dx++) {
      const sx = x * factor + dx, sy = y * factor + dy;
      if (sx < image.width && sy < image.height) { sum += image.rgba[(sy * image.width + sx) * 4 + c]!; count++; }
    }
    rgba[(y * width + x) * 4 + c] = Math.round(sum / count);
  }
  return { width, height, rgba };
}

const hueDistance = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

export type Finding = { criterion: Criterion; score: number; reason: string };

/**
 * Palette and values of one material against its role: the worst of chroma (share above the role's `chromaMax`), hue
 * family (share of chromatic weight more than `hueTolerance` from every swatch the role names), extremes (near-black
 * or near-white) and mean lightness (outside the role's band). Each scores 0 at its allowance and 1 far past it.
 */
export function scorePalette(measure: AlbedoMeasure, role: string, params: RoleParams, style: StyleThresholds = GREYHAVEN_STYLE): Finding {
  const a = style.analysis;
  if (!measure.texels) return { criterion: "palette", score: 0, reason: "" };
  const over = chromaShareAbove(measure, params.chromaMax);
  const hues = params.swatches.map((name) => oklch(...hexRgb((style.palette.swatches as Record<string, string>)[name]!))[2]);
  const offHue = measure.hue.reduce((sum, weight, degree) => sum + (hues.every((h) => hueDistance(degree + 0.5, h) > (params.hueTolerance ?? a.hueTolerance)) ? weight : 0), 0) / measure.texels;
  const [low, high] = params.lightness as [number, number];
  const outside = measure.meanLightness < low ? low - measure.meanLightness : measure.meanLightness > high ? measure.meanLightness - high : 0;
  const parts: [number, string][] = [
    [clamp01((over - params.shareAllowed) / (0.5 - params.shareAllowed)), `${(over * 100).toFixed(0)} % of ${role} surface above chroma ${params.chromaMax}`],
    [clamp01((offHue - params.shareAllowed) / (0.5 - params.shareAllowed)), `${(offHue * 100).toFixed(0)} % of ${role} surface off the palette's hues`],
    [clamp01((measure.extremeShare - a.extremeShareAllowed) / (0.25 - a.extremeShareAllowed)), `${(measure.extremeShare * 100).toFixed(0)} % of ${role} surface near-black or near-white`],
    [clamp01(outside / a.lightnessBandSlack), `${role} mean lightness ${measure.meanLightness.toFixed(2)} outside ${low}–${high}`],
  ];
  const worst = parts.reduce((best, part) => part[0] > best[0] ? part : best);
  return { criterion: "palette", score: round(worst[0]), reason: worst[0] > 0 ? worst[1] : "" };
}

/**
 * Speckle of one material against its role, the worst of: high-frequency lightness and chroma energy (RMS above the
 * blur's band; 1 at twice the allowed RMS), and, where that lightness detail is visible at all (at least
 * `speckleMinNoise`), the share of the texture's lightness variance it holds (1 at 0.3 above the allowed share), which
 * tells fine noise from large, readable shapes of the same contrast.
 */
export function scoreNoise(measure: AlbedoMeasure, role: string, params: RoleParams, style: StyleThresholds = GREYHAVEN_STYLE): Finding {
  const parts: [number, string][] = [
    [clamp01(measure.lumaNoise / params.lumaNoise - 1), `${role} lightness speckle ${measure.lumaNoise.toFixed(3)} (allowed ${params.lumaNoise})`],
    [clamp01(measure.chromaNoise / params.chromaNoise - 1), `${role} chroma speckle ${measure.chromaNoise.toFixed(3)} (allowed ${params.chromaNoise})`],
    [measure.lumaNoise >= style.analysis.speckleMinNoise ? clamp01((measure.detailShare - params.detailShare) / 0.3) : 0,
      `${(measure.detailShare * 100).toFixed(0)} % of the ${role} albedo's contrast is fine detail (allowed ${params.detailShare * 100} %)`],
  ];
  const worst = parts.reduce((best, part) => part[0] > best[0] ? part : best);
  return { criterion: "noise", score: round(worst[0]), reason: worst[0] > 0 ? worst[1] : "" };
}

/** LOD0 triangles against the class budget: 1 at twice the budget; classes without a budget are not scored. */
export function scoreTriangles(triangles: number, assetClass: string, params: ClassParams): Finding {
  if (params.triangles === null) return { criterion: "triangles", score: 0, reason: "" };
  const score = clamp01(triangles / params.triangles - 1);
  return { criterion: "triangles", score: round(score), reason: score > 0 ? `${triangles} LOD0 triangles, ${assetClass} budget ${params.triangles}` : "" };
}

export type TextureFact = { name: string; mediaType: string; width: number; height: number; normal: boolean };
/** Texture limits: KTX2, power-of-two, at most `maxEdge` (normal maps `normalMaxEdge`); a third per problem. */
export function scoreTextures(textures: TextureFact[], style: StyleThresholds = GREYHAVEN_STYLE): Finding {
  const problems: string[] = [];
  const pow2 = (value: number) => value > 0 && (value & (value - 1)) === 0;
  for (const texture of textures) {
    const limit = texture.normal ? style.textures.normalMaxEdge : style.textures.maxEdge;
    if (texture.mediaType !== "image/ktx2") problems.push(`${texture.name} is ${texture.mediaType}, not KTX2`);
    if (Math.max(texture.width, texture.height) > limit) problems.push(`${texture.name} ${texture.width}×${texture.height} over ${limit} px`);
    if (!pow2(texture.width) || !pow2(texture.height)) problems.push(`${texture.name} ${texture.width}×${texture.height} not power-of-two`);
  }
  return { criterion: "textures", score: round(clamp01(problems.length / 3)), reason: problems.slice(0, 2).join("; ") + (problems.length > 2 ? ` (+${problems.length - 2})` : "") };
}

export type LevelFact = { variant: string; triangles: number };
/**
 * The #960 chain: none at all scores `missingChain`; otherwise each missing lod1–lod3 (until a level is trivially
 * small), each level keeping more than half of the one before, an undeclared chain and the declared chain's
 * policy problems add up.
 */
export function scoreLod(levels: LevelFact[], declared: { problems: string[] } | null, params: ClassParams, style: StyleThresholds = GREYHAVEN_STYLE): Finding {
  const policy = style.lod;
  const lod0 = levels[0]?.triangles ?? 0;
  if (!params.levels || lod0 <= policy.trivialTriangles) return { criterion: "lod", score: 0, reason: "" };
  if (levels.length < 2) return { criterion: "lod", score: round(clamp01(policy.missingChain)), reason: `no LOD levels (${lod0} triangles)` };
  // Mesh levels finest first; an impostor (a last level of at most IMPOSTOR_MAX_TRIANGLES) is not one of them.
  const meshes = levels.filter((level, index) => index === 0 || index < levels.length - 1 || level.triangles > IMPOSTOR_MAX_TRIANGLES);
  const reasons: string[] = [];
  let score = 0;
  const missing = meshes.at(-1)!.triangles <= LOD_IRREDUCIBLE_TRIANGLES ? 0 : Math.max(0, params.levels + 1 - meshes.length);
  if (missing) { score += missing * policy.perMissingLevel; reasons.push(`${meshes.length - 1} of ${params.levels} mesh levels`); }
  const notHalving = meshes.slice(1).filter((level, index) => level.triangles > meshes[index]!.triangles / 2);
  if (notHalving.length) { score += notHalving.length * policy.perLevelNotHalving; reasons.push(`${notHalving.map((level) => level.variant).join(", ")} keep more than half`); }
  if (!declared) { score += policy.undeclared; reasons.push("no declared lodChain (tiers, switches)"); }
  else if (declared.problems.length) {
    score += Math.min(1, declared.problems.length / policy.chainProblemsForFull);
    reasons.push(`lodChain: ${declared.problems[0]}${declared.problems.length > 1 ? ` (+${declared.problems.length - 1})` : ""}`);
  }
  return { criterion: "lod", score: round(clamp01(score)), reason: reasons.join("; ") };
}

/** Share (by LOD0 triangles) of the materials whose role the class wants a normal map on, that have none. */
export function scoreNormals(materials: { role: string; weight: number; normal: boolean }[], params: ClassParams, style: StyleThresholds = GREYHAVEN_STYLE): Finding {
  const wants = (role: string) => !style.roles.exempt.includes(role) && (params.normals.includes("*") || params.normals.includes(role));
  const wanting = materials.filter((material) => wants(material.role));
  const total = materials.reduce((sum, material) => sum + material.weight, 0);
  const missing = wanting.filter((material) => !material.normal);
  const share = total ? missing.reduce((sum, material) => sum + material.weight, 0) / total : 0;
  return { criterion: "normals", score: round(share), reason: share > 0 ? `no normal map on ${[...new Set(missing.map((material) => material.role))].join(", ")} (${(share * 100).toFixed(0)} % of triangles)` : "" };
}

/** The asset class of `<release>/<key>` by the first matching rule, else by the measured rig and cut-outs. */
export function assetClass(release: string, key: string, facts: { skinned: boolean; worn: boolean; animated: boolean; cutout: boolean }, style: StyleThresholds = GREYHAVEN_STYLE): string {
  const id = `${release}/${key}`;
  for (const rule of style.classes.rules) if (new RegExp(rule.match, "i").test(id)) return rule.class;
  if (facts.worn) return "character";
  if (facts.skinned || facts.animated) return "creature";
  if (facts.cutout) return "bush";
  return "small-prop";
}

/**
 * A material's role by a `byKey` rule on the entry key (a shared atlas named after its main content, such as dead
 * needle litter on the needle atlas), else by its own and its textures' names, else the entry key, else the class
 * default. A class with `ownRole` (creatures: fur, hide and eyes are all the animal) keeps its default unless a rule
 * names an effect.
 */
export function materialRole(names: string[], key: string, classParams: ClassParams, style: StyleThresholds = GREYHAVEN_STYLE): string {
  const rules = style.roles.rules as { role: string; match: string; byKey?: boolean }[];
  const passes: [string, typeof rules][] = [[key, rules.filter((rule) => rule.byKey)], [names.join(" "), rules], [key, rules]];
  for (const [text, candidates] of passes) for (const rule of candidates) {
    if (!new RegExp(rule.match, "i").test(text)) continue;
    return classParams.ownRole && rule.role !== "effect" ? classParams.defaultRole : rule.role;
  }
  return classParams.defaultRole;
}

export const roleParams = (role: string, style: StyleThresholds = GREYHAVEN_STYLE): RoleParams | null =>
  style.roles.exempt.includes(role) ? null : ((style.roles.params as Record<string, RoleParams>)[role] ?? null);
export const classParams = (name: string, style: StyleThresholds = GREYHAVEN_STYLE): ClassParams =>
  (style.classes.params as Record<string, ClassParams>)[name] ?? (style.classes.params as Record<string, ClassParams>)["small-prop"]!;

/** Weighted sum of the criteria's scores, with the findings sorted by their weighted contribution. */
export function combine(findings: Finding[], style: StyleThresholds = GREYHAVEN_STYLE): { score: number; reasons: Finding[] } {
  const weights = style.weights as Record<Criterion, number>;
  const score = findings.reduce((sum, finding) => sum + finding.score * weights[finding.criterion], 0);
  const reasons = findings.filter((finding) => finding.score > 0)
    .sort((a, b) => b.score * weights[b.criterion] - a.score * weights[a.criterion] || a.criterion.localeCompare(b.criterion));
  return { score: round(score), reasons };
}

/** Triangle-weighted mean of per-material findings of one criterion; materials without a finding (exempt) drop out. */
export function weighted(criterion: Criterion, parts: { weight: number; finding: Finding | null }[]): Finding {
  const scored = parts.filter((part): part is { weight: number; finding: Finding } => part.finding !== null && part.weight > 0);
  const total = scored.reduce((sum, part) => sum + part.weight, 0);
  if (!total) return { criterion, score: 0, reason: "" };
  const score = scored.reduce((sum, part) => sum + part.weight * part.finding.score, 0) / total;
  const worst = scored.reduce((best, part) => part.weight * part.finding.score > best.weight * best.finding.score ? part : best);
  return { criterion, score: round(score), reason: score > 0 ? worst.finding.reason : "" };
}
