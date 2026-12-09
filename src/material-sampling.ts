// Material class and sampling policy for kits (#951, docs/material-sampling.md): what a renderer's optional
// non-repetitive sampling (render-engine#263: hex tiling, world-space mapping, macro variation) may do with each
// material, declared by the recipe that knows it. Also the exemplar checks the declaration relies on: height in
// base-colour alpha, the mean tangent-space slope of a normal map (and its removal from scans), and the exemplar's own
// lattice-excluded self-similarity τ, which render-engine's repetition evidence uses as its duplicate threshold.
//
// Everything here uses only exact IEEE arithmetic (+, −, ×, ÷, sqrt) in fixed orders, so Bun and Chromium agree
// (Material Studio's evidence panel hashes these numbers, src/procedural-material-evidence.ts).
import type { MaterialPreset } from "./procedural-materials.ts";

/**
 * The class decides the sampler, not the material's name (shader-lab#42, "Material classes and recipes"):
 * - `stochastic`: isotropic detail (grass, dirt, rock, sand, plaster); hex tiling with free rotation.
 * - `directional`: an orientation the surface keeps (bark, grain, ripples, strata); hex with no rotation or a 180° flip, larger cells.
 * - `structured`: discrete elements (cobble, planks, bricks, roof tiles); never blended across elements, so no hex.
 * - `periodic-weave`: an intentional periodic micro-structure (linen, wool); the weave stays tiled.
 */
export const MATERIAL_CLASSES = ["stochastic", "directional", "structured", "periodic-weave"] as const;
export type MaterialClass = (typeof MATERIAL_CLASSES)[number];
export const SAMPLING_STOCHASTIC = ["hex", "none"] as const;
export const SAMPLING_ROTATIONS = ["free", "flip", "none"] as const;
export const SAMPLING_WEIGHTS = ["height", "luminance"] as const;
export const LAYOUT_BONDS = ["voronoi", "courses"] as const;

/**
 * Per-material sampling defaults, in the material's own texture space. render-engine#263's `StandardMaterial.sampling`
 * reads them: `stochastic` → `Stochastic::{Hex, None}`, `rotation` → `Hex.rotation`, `latticeScaleRepeats` → `Hex.scale`
 * (in texture repeats), `weight` → `Hex.weight` (`height` = `HeightAlpha`, base-colour alpha holds height),
 * `macroMetres` and `macroStrength` → `Macro::Noise { scale_m, strength }`.
 */
export interface MaterialSampling {
  stochastic: (typeof SAMPLING_STOCHASTIC)[number];
  rotation: (typeof SAMPLING_ROTATIONS)[number];
  latticeScaleRepeats: number;
  weight: (typeof SAMPLING_WEIGHTS)[number];
  macroMetres: number;
  macroStrength: number;
}

/**
 * A structured material's element layout, for a later cell-layout sampler (not hex): `voronoi` cells (cobbles) or
 * `courses` (rows along `rowAxis` of elements with joints offset per row: planks, shingles). `elementsPerTile` counts
 * elements along u and v in one texture repeat; `elementMetres` is their mean size along u and v.
 */
export interface MaterialLayout {
  bond: (typeof LAYOUT_BONDS)[number];
  rowAxis?: "u" | "v";
  jointOffset?: "random";
  elementsPerTile: [number, number];
  elementMetres: [number, number];
}

export interface MaterialDeclaration {
  class: MaterialClass;
  sampling: MaterialSampling;
  layout?: MaterialLayout;
}

/** Defaults per class (owner can override per material in the kit). Macro: render-engine#263's 9 m at ±18 %. */
export function classSampling(materialClass: MaterialClass, { heightAlpha }: { heightAlpha: boolean }): MaterialSampling {
  const weight = heightAlpha ? "height" : "luminance";
  switch (materialClass) {
    case "stochastic": return { stochastic: "hex", rotation: "free", latticeScaleRepeats: 1, weight, macroMetres: 9, macroStrength: .18 };
    case "directional": return { stochastic: "hex", rotation: "flip", latticeScaleRepeats: 2, weight, macroMetres: 9, macroStrength: .18 };
    case "structured": return { stochastic: "none", rotation: "none", latticeScaleRepeats: 1, weight, macroMetres: 9, macroStrength: .18 };
    case "periodic-weave": return { stochastic: "none", rotation: "none", latticeScaleRepeats: 1, weight, macroMetres: 9, macroStrength: 0 };
  }
}

const round = (x: number, digits = 6) => { const k = 10 ** digits; return Math.round(x * k) / k + 0; };

/** The class a generator preset falls in by its family and pattern; `undefined` for a pattern this table doesn't know. */
export function presetMaterialClass(preset: Pick<MaterialPreset, "family" | "params">): MaterialClass | undefined {
  const p = preset.params;
  switch (preset.family) {
    case "cloth": return "periodic-weave";
    case "leather": return "stochastic";
    case "metal": return p.finish === "brushed" ? "directional" : "stochastic";
    case "wood": return p.pattern === "planks" ? "structured" : "directional";
    case "stone": return p.pattern === "cobble" ? "structured" : p.pattern === "slate" ? "directional" : "stochastic";
    case "ground": return (p.kind === "sand" || p.kind === "tilled") && Number(p.ripples) > 0 ? "directional" : "stochastic";
    case "roof": return "structured";
    case "paper": return Number(p.fibres) > 0 ? "directional" : "stochastic";
  }
  return undefined;
}

/** A structured preset's element layout, from its generator parameters. */
export function presetLayout(preset: Pick<MaterialPreset, "family" | "params" | "metresPerTile">): MaterialLayout | undefined {
  const p = preset.params, m = preset.metresPerTile;
  if (preset.family === "stone" && p.pattern === "cobble") {
    const cells = Number(p.cells);
    return { bond: "voronoi", elementsPerTile: [cells, cells], elementMetres: [round(m / cells), round(m / cells)] };
  }
  if (preset.family === "wood" && p.pattern === "planks") {
    // `boardsPerRow` 0 runs each board the whole tile.
    const along = Math.max(1, Number(p.boardsPerRow)), rows = Number(p.planks);
    return { bond: "courses", rowAxis: "u", jointOffset: "random", elementsPerTile: [along, rows], elementMetres: [round(m / along), round(m / rows)] };
  }
  if (preset.family === "roof") {
    const width = (Number(p.widthMin) + Number(p.widthMax)) / 2, courses = Number(p.courses);
    return { bond: "courses", rowAxis: "u", jointOffset: "random", elementsPerTile: [round(1 / width, 4), courses], elementMetres: [round(m * width), round(m / courses)] };
  }
  return undefined;
}

/**
 * A preset's declaration: its class's defaults with any `override` on top. `heightAlpha` says whether the kit ships
 * height in base-colour alpha (then hex blends by height, else by luminance).
 */
export function presetDeclaration(
  preset: Pick<MaterialPreset, "id" | "family" | "params" | "metresPerTile">,
  { heightAlpha, override = {} }: { heightAlpha: boolean; override?: MaterialDeclarationOverride },
): MaterialDeclaration {
  const materialClass = override.class ?? presetMaterialClass(preset);
  if (!materialClass) throw new Error(`${preset.id}: no material class for this pattern; declare one`);
  const layout = override.layout ?? (materialClass === "structured" ? presetLayout(preset) : undefined);
  return { class: materialClass, sampling: { ...classSampling(materialClass, { heightAlpha }), ...override.sampling }, ...(layout ? { layout } : {}) };
}
export type MaterialDeclarationOverride = { class?: MaterialClass; sampling?: Partial<MaterialSampling>; layout?: MaterialLayout };

/**
 * Checks a declaration: a known class, every sampling field present and in range, and the class's rules (structured
 * and weave materials never hex-blend; directional ones never rotate freely; structured ones carry a layout).
 * `heightAlpha` false rejects a height weight, since there is no height to blend by.
 */
export function checkMaterialDeclaration(value: unknown, { heightAlpha = true }: { heightAlpha?: boolean } = {}): { pass: boolean; problems: string[] } {
  const problems: string[] = [];
  const d = (value ?? {}) as Partial<MaterialDeclaration>;
  const oneOf = <T extends readonly string[]>(list: T, v: unknown): v is T[number] => typeof v === "string" && (list as readonly string[]).includes(v);
  const positive = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0;
  if (!oneOf(MATERIAL_CLASSES, d.class)) problems.push(`class must be one of ${MATERIAL_CLASSES.join(", ")}`);
  const s = (d.sampling ?? {}) as Partial<MaterialSampling>;
  if (!d.sampling) problems.push("sampling is missing");
  else {
    if (!oneOf(SAMPLING_STOCHASTIC, s.stochastic)) problems.push("sampling.stochastic must be hex or none");
    if (!oneOf(SAMPLING_ROTATIONS, s.rotation)) problems.push("sampling.rotation must be free, flip or none");
    if (!positive(s.latticeScaleRepeats)) problems.push("sampling.latticeScaleRepeats must be > 0");
    if (!oneOf(SAMPLING_WEIGHTS, s.weight)) problems.push("sampling.weight must be height or luminance");
    else if (s.weight === "height" && !heightAlpha) problems.push("sampling.weight is height, but the base colour carries no height alpha");
    if (!positive(s.macroMetres)) problems.push("sampling.macroMetres must be > 0");
    if (typeof s.macroStrength !== "number" || !(s.macroStrength >= 0 && s.macroStrength <= 1)) problems.push("sampling.macroStrength must be in 0..1");
  }
  if ((d.class === "structured" || d.class === "periodic-weave") && s.stochastic === "hex") problems.push(`a ${d.class} material must not hex-blend (sampling.stochastic none)`);
  if (d.class === "directional" && s.rotation === "free") problems.push("a directional material must not rotate freely (rotation flip or none)");
  if (d.class === "structured") {
    const l = d.layout;
    if (!l) problems.push("a structured material needs a layout");
    else {
      if (!oneOf(LAYOUT_BONDS, l.bond)) problems.push(`layout.bond must be one of ${LAYOUT_BONDS.join(", ")}`);
      const pair = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every(positive);
      if (!pair(l.elementsPerTile)) problems.push("layout.elementsPerTile must be two numbers > 0");
      if (!pair(l.elementMetres)) problems.push("layout.elementMetres must be two numbers > 0");
    }
  }
  return { pass: problems.length === 0, problems };
}

// --- height in base-colour alpha --------------------------------------------------------------------------------------

/** Height percentiles that map to alpha 128 and 255 (greyhaven-terrain's convention, shared by the material kits). */
export const HEIGHT_ALPHA_PERCENTILES = [0.01, 0.99] as const;

/**
 * Base-colour alpha from a height map's red channel (RGBA8 pixels): h is the height normalised so its 1st percentile
 * maps to 0 and its 99th to 1 (clamped), and alpha = round(255 * (0.5 + 0.5 * h)), so alpha lies in 128..255 and a
 * renderer reads h = 2 × alpha − 1. The 128 floor keeps every texel above an `alphaCutoff` of 0.5.
 */
export function heightAlpha(heightRgba: Uint8Array): { alpha: Uint8Array; low: number; high: number } {
  const count = heightRgba.length / 4;
  const histogram = new Uint32Array(256);
  for (let index = 0; index < count; index += 1) histogram[heightRgba[index * 4]!]! += 1;
  const percentile = (fraction: number) => {
    const target = fraction * count;
    let cumulative = 0;
    for (let value = 0; value < 256; value += 1) {
      cumulative += histogram[value]!;
      if (cumulative >= target) return value;
    }
    return 255;
  };
  const [low, high] = HEIGHT_ALPHA_PERCENTILES.map(percentile) as [number, number];
  const span = Math.max(high - low, 1);
  const table = new Uint8Array(256);
  for (let value = 0; value < 256; value += 1) {
    const h = Math.min(1, Math.max(0, (value - low) / span));
    table[value] = Math.round(255 * (0.5 + 0.5 * h));
  }
  const alpha = new Uint8Array(count);
  for (let index = 0; index < count; index += 1) alpha[index] = table[heightRgba[index * 4]!]!;
  return { alpha, low, high };
}

/** A copy of an RGBA8 base colour with its alpha replaced by `heightAlpha` of the height map. */
export function withHeightAlpha(baseColor: Uint8Array, heightRgba: Uint8Array) {
  if (baseColor.length !== heightRgba.length) throw new Error("base colour and height sizes differ");
  const { alpha, low, high } = heightAlpha(heightRgba);
  const pixels = baseColor.slice();
  for (let index = 0; index < alpha.length; index += 1) pixels[index * 4 + 3] = alpha[index]!;
  return { pixels, low, high };
}

// --- normal maps: mean slope and its removal --------------------------------------------------------------------------

/**
 * The largest mean tangent-space slope a shipped normal map may have: the mean normal's |(x / z, y / z)| ≤ 0.02, about
 * 1.1°. A periodic height field's mean per-texel slope is exactly 0, but its mean normal can lean a little where its
 * relief is asymmetric (the generated oak planks: 0.013 at 2048 px). The shader-lab#42 report counts the rock scan
 * (0.019) as unbiased; the grass scan (0.13, about 7.5°) and the sand (0.18, about 10°) are not.
 */
export const MEAN_SLOPE_TOLERANCE = .02;

const decode = (byte: number) => byte / 127.5 - 1;
const encode = (v: number) => Math.min(255, Math.max(0, Math.round((v + 1) * 127.5)));

/** The unrounded mean of the decoded normals (OpenGL, byte / 127.5 − 1). */
function meanNormalOf(normal: Uint8Array): [number, number, number] {
  const count = normal.length / 4;
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < normal.length; i += 4) { nx += decode(normal[i]!); ny += decode(normal[i + 1]!); nz += decode(normal[i + 2]!); }
  return [nx / count, ny / count, nz / count];
}

/**
 * The mean decoded normal of an RGBA8 normal map and its tangent-space slope (x / z, y / z), and whether the slope's
 * magnitude is within `MEAN_SLOPE_TOLERANCE`. The slope of the mean normal, not the mean of per-texel slopes: scans
 * have texels near or past grazing (z ≤ 0), whose per-texel slope is unbounded.
 */
export function normalMeanSlope(normal: Uint8Array) {
  const [x, y, z] = meanNormalOf(normal);
  const sx = x / z, sy = y / z, magnitude = round(Math.sqrt(sx * sx + sy * sy));
  return {
    meanNormal: [round(x, 4), round(y, 4), round(z, 4)] as [number, number, number],
    meanSlope: [round(sx), round(sy)] as [number, number], magnitude, tolerance: MEAN_SLOPE_TOLERANCE, pass: magnitude <= MEAN_SLOPE_TOLERANCE,
  };
}

/**
 * Rotates every normal by the rotation that takes the unit vector `from` to `to` (Rodrigues, without trigonometry:
 * R = I + [v]× + [v]×² / (1 + c), v = from × to, c = from · to) and renormalises it. Alpha is kept.
 */
function rotateNormalMap(normal: Uint8Array, from: readonly [number, number, number], to: readonly [number, number, number]): Uint8Array {
  const [ax, ay, az] = from, [bx, by, bz] = to;
  const vx = ay * bz - az * by, vy = az * bx - ax * bz, vz = ax * by - ay * bx, k = 1 / (1 + ax * bx + ay * by + az * bz);
  const m = [
    1 - (vy * vy + vz * vz) * k, -vz + vx * vy * k, vy + vx * vz * k,
    vz + vx * vy * k, 1 - (vx * vx + vz * vz) * k, -vx + vy * vz * k,
    -vy + vx * vz * k, vx + vy * vz * k, 1 - (vx * vx + vy * vy) * k,
  ];
  const out = normal.slice();
  for (let i = 0; i < out.length; i += 4) {
    const x = decode(normal[i]!), y = decode(normal[i + 1]!), z = decode(normal[i + 2]!);
    const rx = m[0]! * x + m[1]! * y + m[2]! * z, ry = m[3]! * x + m[4]! * y + m[5]! * z, rz = m[6]! * x + m[7]! * y + m[8]! * z;
    const length = Math.sqrt(rx * rx + ry * ry + rz * rz);
    if (length < 1e-6) { out[i] = 128; out[i + 1] = 128; out[i + 2] = 255; continue; }
    out[i] = encode(rx / length); out[i + 1] = encode(ry / length); out[i + 2] = encode(rz / length);
  }
  return out;
}

const unit = (x: number, y: number, z: number): [number, number, number] => { const l = Math.sqrt(x * x + y * y + z * z); return [x / l, y / l, z / l]; };

/** Tilts a normal map so a flat surface's normal gets the tangent-space `slope`: the biased-scan fixture. */
export function tiltNormalMap(normal: Uint8Array, slope: readonly [number, number]): Uint8Array {
  return rotateNormalMap(normal, [0, 0, 1], unit(slope[0], slope[1], 1));
}

/**
 * Removes a normal map's mean slope (#951): every imported scan goes through this at import. Every normal is rotated
 * by the rotation that takes the mean normal to +Z, then renormalised, so the mean normal's slope becomes 0 up to
 * quantisation. To first order that subtracts the mean slope from every texel's slope; unlike shearing x / z it is
 * defined for texels at or past grazing.
 */
export function debiasNormalMap(normal: Uint8Array) {
  const before = normalMeanSlope(normal);
  const pixels = rotateNormalMap(normal, unit(...meanNormalOf(normal)), [0, 0, 1]);
  return { pixels, removedSlope: before.meanSlope, before, after: normalMeanSlope(pixels) };
}

// --- internal self-similarity τ ---------------------------------------------------------------------------------------

/**
 * How τ is measured (shader-lab#42 experiment 1, adapted to a periodic exemplar): the base colour's linear luminance
 * box-averaged to `analysisSize` px per repeat; `probes` square patches of `patch` px (a quarter repeat) at hashed
 * positions; each patch's best normalised cross-correlation against every other position of the tile on the torus,
 * excluding offsets within `minSeparation` px of the lattice (its own copies in every repeat); τ is the 95th percentile
 * (linear interpolation) of those maxima. Intentional structure (stones, boards, a weave) therefore raises τ, and a
 * renderer's duplicate-patch rate above τ measures repetition the exemplar itself doesn't have.
 */
export const SELF_SIMILARITY = { analysisSize: 128, patch: 32, probes: 48, minSeparation: 48, percentile: .95, seed: 99 } as const;

let lumaTable: Float64Array | undefined;
function linearLuma() {
  if (!lumaTable) {
    lumaTable = new Float64Array(256);
    for (let b = 0; b < 256; b += 1) {
      const c = b / 255;
      // sRGB decode, rounded to 1e-9 so engine differences in `**` cannot change a result.
      lumaTable[b] = Math.round((c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4) * 1e9) / 1e9;
    }
  }
  return lumaTable;
}

/** The exemplar's internal self-similarity τ from a square sRGB RGBA8 base colour (power-of-two `size`). */
export function selfSimilarity(baseColor: Uint8Array, size: number) {
  const { analysisSize, patch: P, probes, minSeparation, percentile, seed } = SELF_SIMILARITY;
  const table = linearLuma();
  let n = size, luma = new Float64Array(size * size);
  for (let i = 0; i < size * size; i += 1) luma[i] = .2126 * table[baseColor[i * 4]!]! + .7152 * table[baseColor[i * 4 + 1]!]! + .0722 * table[baseColor[i * 4 + 2]!]!;
  while (n > analysisSize) {
    const h = n / 2, down = new Float64Array(h * h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < h; x += 1) {
      const a = 2 * y * n + 2 * x;
      down[y * h + x] = (luma[a]! + luma[a + 1]! + luma[a + n]! + luma[a + n + 1]!) / 4;
    }
    luma = down; n = h;
  }
  const A = n, W = A + P, pad = new Float64Array(W * W);
  for (let y = 0; y < W; y += 1) for (let x = 0; x < W; x += 1) pad[y * W + x] = luma[(y % A) * A + (x % A)]!;
  // Each window's sum of squared deviations, in a fixed order.
  const variance = new Float64Array(A * A);
  for (let y = 0; y < A; y += 1) for (let x = 0; x < A; x += 1) {
    let s = 0, s2 = 0;
    for (let j = 0; j < P; j += 1) { const row = (y + j) * W + x; for (let i = 0; i < P; i += 1) { const v = pad[row + i]!; s += v; s2 += v * v; } }
    const v = s2 - s * s / (P * P);
    variance[y * A + x] = v > 1e-12 ? v : 1e-12;
  }
  // Probe positions from an integer hash (xorshift32), identical in every engine.
  let state = (seed * 2654435761) >>> 0 || 1;
  const next = () => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state; };
  const minSq = minSeparation * minSeparation, maxima: number[] = [];
  const probe = new Float64Array(P * P);
  for (let k = 0; k < probes; k += 1) {
    const py = next() % A, px = next() % A;
    let mean = 0;
    for (let j = 0; j < P; j += 1) for (let i = 0; i < P; i += 1) mean += pad[(py + j) * W + px + i]!;
    mean /= P * P;
    let norm = 0;
    for (let j = 0; j < P; j += 1) for (let i = 0; i < P; i += 1) { const v = pad[(py + j) * W + px + i]! - mean; probe[j * P + i] = v; norm += v * v; }
    norm = Math.sqrt(norm) + 1e-12;
    let best = -1;
    for (let y = 0; y < A; y += 1) {
      const dy0 = (y - py + A) % A, dy = dy0 < A - dy0 ? dy0 : A - dy0;
      for (let x = 0; x < A; x += 1) {
        const dx0 = (x - px + A) % A, dx = dx0 < A - dx0 ? dx0 : A - dx0;
        if (dy * dy + dx * dx < minSq) continue;
        let cc = 0;
        for (let j = 0; j < P; j += 1) { const row = (y + j) * W + x, pr = j * P; for (let i = 0; i < P; i += 1) cc += probe[pr + i]! * pad[row + i]!; }
        const ncc = cc / (norm * Math.sqrt(variance[y * A + x]!));
        if (ncc > best) best = ncc;
      }
    }
    maxima.push(best);
  }
  const sorted = maxima.slice().sort((a, b) => a - b), at = percentile * (sorted.length - 1), lo = Math.floor(at);
  const tau = sorted[lo]! + (sorted[Math.min(lo + 1, sorted.length - 1)]! - sorted[lo]!) * (at - lo);
  return {
    basis: "measured" as const, tau: round(tau, 4), analysisSize: A, patch: P, probes, minSeparation, percentile,
    medianMaximum: round(sorted[Math.floor(sorted.length / 2)]!, 4),
    method: "linear luminance box-averaged to analysisSize px per repeat; best NCC of each probe patch on the torus, lattice offsets within minSeparation px excluded; τ = the percentile of the maxima",
  };
}
