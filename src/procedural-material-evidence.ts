// Texture validation and cost evidence for procedural materials (#880, docs/procedural-materials.md#evidence). One
// module for the headless build (`build-procedural-material.ts --evidence`) and Material Studio's evidence worker, so
// both report the same numbers for the same preset or recipe. It extends the generator's own checks (#861, #873) and
// the texture-set conventions of #124 with evidence a reviewer can read: literal channel hashes, exact tiling, seam
// steps, normal validity, mip seams, estimated GPU residency under stated transcode assumptions, resolution
// comparisons, and negative controls that show each check catches what it claims to. It generates nothing new: every
// map comes from `generateMaterial` or `composeMaterial`.
//
// Every section says whether it is measured (computed from these pixels) or estimated (derived from sizes and stated
// format assumptions). The deterministic part is hashed into `evidenceSha256`, which Bun and Chromium agree on; only
// exact IEEE arithmetic (+, −, ×, ÷, sqrt) and fixed summation orders are used there. Timings are measured too, but on
// one machine, and stay outside the digest. Actual GPU timings belong to render-engine (#210, #213).
import { canonicalJson } from "./canonical.ts";
import {
  MATERIAL_CHANNELS, MATERIAL_FAMILY_SPECS, MATERIAL_SIZES, PROCEDURAL_MATERIALS_GENERATOR, PROCEDURAL_MATERIALS_VERSION, generateMaterial,
  type MaterialChannel, type MaterialMaps, type MaterialPreset,
} from "./procedural-materials.ts";
import { PROCEDURAL_MATERIAL_LAYERS_VERSION, composeMaterial, type LoadedMaterialGuide, type MaterialRecipe } from "./procedural-material-layers.ts";
import type { TextureEncoding } from "../scripts/pack-downloads.ts";
import {
  checkMaterialDeclaration, normalMeanSlope, presetDeclaration, selfSimilarity, tiltNormalMap, type MaterialDeclaration,
} from "./material-sampling.ts";

export const PROCEDURAL_MATERIAL_EVIDENCE_SCHEMA = "procedural-material-evidence-v1";

/**
 * Where actual GPU cost lives. render-engine draws the procedural materials and times them (#210); #213 publishes its
 * results as a machine-readable report keyed by each material's preset SHA-256, live at `reportUrl` since render-engine #219
 * deployed it (2026-12-02); `published` makes the workbench link the report itself rather than only the issues.
 */
export const RENDER_ENGINE_MATERIAL_BENCH = {
  showcase: "https://github.com/moritzbrantner/render-engine/issues/210",
  reports: "https://github.com/moritzbrantner/render-engine/issues/213",
  reportUrl: "https://moritzbrantner.github.io/render-engine/materials/report.json",
  schema: "render-engine-material-bench-v1",
  published: true,
} as const;

type Hash = (bytes: Uint8Array) => string | Promise<string>;
const round = (x: number, digits = 4) => { const k = 10 ** digits; return Math.round(x * k) / k + 0; };

// --- consumer textures and their estimated GPU residency --------------------------------------------------------------

export interface ConsumerTexture { channel: MaterialChannel; encoding: TextureEncoding; size: number }

/**
 * The KTX2 files a consumer of the family would load, with the kits' encodings (src/ktx2-encodings.ts): garment layers
 * the neutral shading (ETC1S) and the normal (UASTC), as roughness and metallic are scalars there; terrain and scenery
 * base colour (ETC1S), normal (UASTC) and the glTF metallicRoughness (ORM) map (ETC1S), terrain's normal and ORM at
 * half size; roofs also the wear mask (UASTC).
 */
export function consumerTextures(preset: MaterialPreset): ConsumerTexture[] {
  const spec = MATERIAL_FAMILY_SPECS[preset.family];
  if (spec.garmentFamily) return [{ channel: "neutral", encoding: "etc1s-srgb", size: preset.size }, { channel: "normal", encoding: "uastc", size: preset.size }];
  const half = spec.consumer === "terrain" ? Math.max(128, preset.size / 2) : preset.size;
  return [{ channel: "baseColor", encoding: "etc1s-srgb", size: preset.size }, { channel: "normal", encoding: "uastc", size: half }, { channel: "orm", encoding: "etc1s-linear", size: half },
    ...(preset.family === "roof" ? [{ channel: "wearMask" as const, encoding: "uastc" as const, size: preset.size }] : [])];
}

/**
 * What a Basis Universal texture becomes on the GPU is the transcoder's choice per device, so residency is an estimate
 * under these assumptions. `assumed` is the convention the kit cost reports use (report-kit-costs.ts: one byte per
 * texel, BC7 or ASTC 4×4 on desktop and mobile); `lowerBound` is the smallest an opaque ETC1S texture can transcode
 * to; `uncompressed` is the RGBA8 fallback a renderer without a transcoder (or a PNG) uploads.
 */
export const TRANSCODE_ASSUMPTIONS: Readonly<Record<TextureEncoding, { assumed: string; bitsPerTexel: number; lowerBound?: { format: string; bitsPerTexel: number } }>> = {
  "etc1s-srgb": { assumed: "BC7 / ASTC 4×4 / ETC2 RGBA8 (sRGB)", bitsPerTexel: 8, lowerBound: { format: "BC1 / ETC2 RGB (sRGB)", bitsPerTexel: 4 } },
  "etc1s-linear": { assumed: "BC7 / ASTC 4×4 / ETC2 RGBA8", bitsPerTexel: 8, lowerBound: { format: "BC1 / ETC2 RGB", bitsPerTexel: 4 } },
  "uastc": { assumed: "BC7 / ASTC 4×4", bitsPerTexel: 8 },
  "uastc-srgb": { assumed: "BC7 / ASTC 4×4 (sRGB)", bitsPerTexel: 8 },
};

/** Bytes of a full mip chain of a square `size` texture at `bitsPerTexel` in 4×4 blocks (or plain texels with `block` 1). */
export function mipChainBytes(size: number, bitsPerTexel: number, block = 4) {
  let bytes = 0, levels = 0;
  for (let s = size; ; s = Math.max(1, s >> 1)) {
    const side = Math.ceil(s / block) * block;
    bytes += side * side * bitsPerTexel / 8; levels += 1;
    if (s === 1) break;
  }
  return { bytes, levels };
}

export function estimateResidency(textures: readonly ConsumerTexture[]) {
  const rows = textures.map((t) => {
    const a = TRANSCODE_ASSUMPTIONS[t.encoding], chain = mipChainBytes(t.size, a.bitsPerTexel);
    return {
      channel: t.channel, encoding: t.encoding, size: t.size, mipLevels: chain.levels, assumedFormat: a.assumed, bytes: chain.bytes,
      ...(a.lowerBound ? { lowerBoundFormat: a.lowerBound.format, lowerBoundBytes: mipChainBytes(t.size, a.lowerBound.bitsPerTexel).bytes } : {}),
      uncompressedBytes: mipChainBytes(t.size, 32, 1).bytes,
    };
  });
  const sum = (key: "bytes" | "uncompressedBytes") => rows.reduce((total, row) => total + row[key], 0);
  return {
    basis: "estimated" as const,
    note: "full mip chains; block formats pad each level to whole 4×4 blocks; the device's transcoder picks the real format",
    textures: rows, totalBytes: sum("bytes"), lowerBoundBytes: rows.reduce((total, row) => total + (row.lowerBoundBytes ?? row.bytes), 0), uncompressedBytes: sum("uncompressedBytes"),
  };
}

// --- measured image statistics ----------------------------------------------------------------------------------------

/** One direction's seam step: the mean byte step across the wrap edge beside the mean steps across interior edges. */
export interface SeamStep { seam: number; interiorMedian: number; interiorMax: number; pass: boolean }

/**
 * Mean absolute byte difference between neighbouring columns (u) and rows (v), per edge, over channels `rgb` (indices
 * into RGBA). The edge between the last and first column is the wrap seam a tiled texture shows. It passes when its
 * step is no larger than the largest interior step, with a small tolerance (`max × 1.25 + 1`): a tile whose seam is a
 * pattern edge (a board joint) has interior edges like it, while a cut that does not tile stands out.
 */
export function seamSteps(pixels: Uint8Array, size: number, rgb: readonly number[] = [0, 1, 2]): { u: SeamStep; v: SeamStep } {
  const step = (horizontal: boolean) => {
    const edges = new Float64Array(size);
    for (let e = 0; e < size; e += 1) {
      let sum = 0;
      const next = (e + 1) % size;
      for (let t = 0; t < size; t += 1) {
        const a = (horizontal ? t * size + e : e * size + t) * 4, b = (horizontal ? t * size + next : next * size + t) * 4;
        for (const c of rgb) sum += Math.abs(pixels[a + c]! - pixels[b + c]!);
      }
      edges[e] = sum / (size * rgb.length);
    }
    const seam = edges[size - 1]!, interior = Array.from(edges.subarray(0, size - 1)).sort((x, y) => x - y);
    const interiorMax = interior[interior.length - 1] ?? 0, interiorMedian = interior[Math.floor(interior.length / 2)] ?? 0;
    return { seam: round(seam), interiorMedian: round(interiorMedian), interiorMax: round(interiorMax), pass: seam <= interiorMax * 1.25 + 1 };
  };
  return { u: step(true), v: step(false) };
}

/**
 * Exact periodicity: the maps generated half a tile further on must equal the tile rolled by half a tile. Domain warps
 * can move a sample by an ulp, so a rare byte may differ by one (the generator test's tolerance).
 */
export function periodicity(plain: Uint8Array, shifted: Uint8Array, size: number) {
  const half = size / 2;
  let differing = 0, maxDiff = 0;
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) for (let c = 0; c < 4; c += 1) {
    const d = Math.abs(shifted[(y * size + x) * 4 + c]! - plain[(((y + half) % size) * size + (x + half) % size) * 4 + c]!);
    if (d) differing += 1;
    if (d > maxDiff) maxDiff = d;
  }
  const values = size * size * 4;
  return { maxDiff, differing, differingShare: round(differing / values, 6), pass: maxDiff <= 1 && differing < values * .001 };
}

const NORMAL_UNIT_TOLERANCE = .02, CONVENTION_CORRELATION = .2;

function correlation(a: Float64Array, b: Float64Array) {
  let ma = 0, mb = 0;
  for (let i = 0; i < a.length; i += 1) { ma += a[i]!; mb += b[i]!; }
  ma /= a.length; mb /= b.length;
  let cov = 0, va = 0, vb = 0;
  for (let i = 0; i < a.length; i += 1) { const da = a[i]! - ma, db = b[i]! - mb; cov += da * db; va += da * da; vb += db * db; }
  return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : 0;
}

/**
 * Normal-map validity, measured: unit length after decoding (byte / 127.5 − 1), no texel facing into the surface
 * (z ≤ 0), opaque alpha, and the green-channel convention. The convention is read from the height map: in the OpenGL
 * (+Y up the image, glTF) convention a normal leans away from rising height, so its x correlates with the height falling
 * to the right and its y with the height falling upwards. A strongly negative y correlation (with x confirming the
 * relation holds at all) is a DirectX (−Y) normal; a weak one is inconclusive (flat or unrelated relief), not a failure.
 */
export function normalValidity(normal: Uint8Array, height: Uint8Array, size: number) {
  const count = size * size, nx = new Float64Array(count), ny = new Float64Array(count), sx = new Float64Array(count), sy = new Float64Array(count);
  let errSum = 0, errMax = 0, nonPositiveZ = 0, translucent = 0;
  for (let y = 0; y < size; y += 1) {
    const up = ((y + size - 1) % size) * size, down = ((y + 1) % size) * size;
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x, o = i * 4;
      const vx = normal[o]! / 127.5 - 1, vy = normal[o + 1]! / 127.5 - 1, vz = normal[o + 2]! / 127.5 - 1;
      const err = Math.abs(Math.sqrt(vx * vx + vy * vy + vz * vz) - 1);
      errSum += err; if (err > errMax) errMax = err;
      if (vz <= 0) nonPositiveZ += 1;
      if (normal[o + 3] !== 255) translucent += 1;
      nx[i] = vx; ny[i] = vy;
      sx[i] = height[(y * size + (x + size - 1) % size) * 4]! - height[(y * size + (x + 1) % size) * 4]!;
      sy[i] = height[(down + x) * 4]! - height[(up + x) * 4]!;
    }
  }
  const rx = correlation(nx, sx), ry = correlation(ny, sy);
  const yAxis = rx < CONVENTION_CORRELATION ? "inconclusive" : ry >= CONVENTION_CORRELATION ? "positive" : ry <= -CONVENTION_CORRELATION ? "negative" : "inconclusive";
  return {
    basis: "measured" as const, declaredYAxis: "positive" as const,
    unitLengthError: { mean: round(errSum / count, 5), max: round(errMax, 5), tolerance: NORMAL_UNIT_TOLERANCE },
    nonPositiveZ, translucent,
    yAxis: { fromHeight: yAxis, correlationX: round(rx), correlationY: round(ry) },
    pass: errMax <= NORMAL_UNIT_TOLERANCE && nonPositiveZ === 0 && translucent === 0 && yAxis !== "negative",
  };
}

/** One 2×2 box-filter mip step (power-of-two sides, so the filter never crosses the wrap edge), rounded half up. */
export function boxDown(pixels: Uint8Array, size: number) {
  const s = size / 2, out = new Uint8Array(s * s * 4);
  for (let y = 0; y < s; y += 1) for (let x = 0; x < s; x += 1) for (let c = 0; c < 4; c += 1) {
    const a = ((2 * y) * size + 2 * x) * 4 + c, b = ((2 * y + 1) * size + 2 * x) * 4 + c;
    out[(y * s + x) * 4 + c] = (pixels[a]! + pixels[a + 4]! + pixels[b]! + pixels[b + 4]! + 2) >> 2;
  }
  return out;
}

/**
 * Seam steps are judged only on levels of at least 32² (`MIP_SEAM_ASSESSED`): a smaller level has too few interior
 * edges for its largest step to be a fair yardstick, so its numbers are shown without a verdict.
 */
export const MIP_SEAM_ASSESSED = 32;
export type MipSeamLevel = { level: number; size: number; u: SeamStep; v: SeamStep; assessed: boolean };

/** Seam steps of each level of a square mip chain (any encoder's, transcoded to RGBA8), from level 0 down. */
export function levelSeams(levels: readonly { size: number; pixels: Uint8Array }[], rgb: readonly number[] = [0, 1, 2]): MipSeamLevel[] {
  return levels.map(({ size, pixels }, level) => ({ level, size, ...seamSteps(pixels, size, rgb), assessed: size >= MIP_SEAM_ASSESSED }));
}
export const mipSeamsPass = (levels: readonly MipSeamLevel[]) => levels.every((l) => !l.assessed || (l.u.pass && l.v.pass));

/** The 2×2 box chain of a square power-of-two tile down to 8², as a renderer's `generateMipmap` gives it. */
export function boxChain(pixels: Uint8Array, size: number) {
  const levels = [{ size, pixels }];
  for (let s = size, p = pixels; s > 8; s >>= 1) { p = boxDown(p, s); levels.push({ size: s >> 1, pixels: p }); }
  return levels;
}
export const mipSeams = (pixels: Uint8Array, size: number, rgb: readonly number[] = [0, 1, 2]) => levelSeams(boxChain(pixels, size), rgb);

/** Wrapped bilinear upsampling of a square RGBA8 image to `size`, unrounded, for comparisons only. */
function upsample(pixels: Uint8Array, from: number, size: number) {
  const out = new Float64Array(size * size * 4), k = from / size;
  for (let y = 0; y < size; y += 1) {
    const fy = (y + .5) * k - .5, y0 = Math.floor(fy), ty = fy - y0, r0 = ((y0 % from) + from) % from, r1 = (r0 + 1) % from;
    for (let x = 0; x < size; x += 1) {
      const fx = (x + .5) * k - .5, x0 = Math.floor(fx), tx = fx - x0, c0 = ((x0 % from) + from) % from, c1 = (c0 + 1) % from;
      for (let c = 0; c < 4; c += 1) {
        const a = pixels[(r0 * from + c0) * 4 + c]!, b = pixels[(r0 * from + c1) * 4 + c]!, d = pixels[(r1 * from + c0) * 4 + c]!, e = pixels[(r1 * from + c1) * 4 + c]!;
        out[(y * size + x) * 4 + c] = (a * (1 - tx) + b * tx) * (1 - ty) + (d * (1 - tx) + e * tx) * ty;
      }
    }
  }
  return out;
}

function rmse(original: Uint8Array, approx: Float64Array, rgb: readonly number[]) {
  let sum = 0;
  for (let i = 0; i < original.length; i += 4) for (const c of rgb) { const d = original[i + c]! - approx[i + c]!; sum += d * d; }
  return Math.sqrt(sum / (original.length / 4 * rgb.length));
}

/**
 * Resolution comparison: the material shipped at each smaller size. Detail lost is measured as the RMS byte error of the
 * full-size base colour and normal against their box-downsampled versions upsampled back (bilinear, wrapped): what a
 * smaller texture can no longer show. Residency and texel density come with each size.
 */
export function resolutionComparison(maps: MaterialMaps, preset: MaterialPreset) {
  const sizes = MATERIAL_SIZES.filter((s) => s <= maps.size).reverse();
  const rows = [];
  let colour = maps.baseColor, normal = maps.normal, current = maps.size;
  for (const size of sizes) {
    while (current > size) { colour = boxDown(colour, current); normal = boxDown(normal, current); current /= 2; }
    const scaled = { ...preset, size } as MaterialPreset;
    rows.push({
      size, texelsPerMetre: round(size / preset.metresPerTile, 2),
      baseColorRmse: size === maps.size ? 0 : round(rmse(maps.baseColor, upsample(colour, size, maps.size), [0, 1, 2]), 3),
      normalRmse: size === maps.size ? 0 : round(rmse(maps.normal, upsample(normal, size, maps.size), [0, 1, 2]), 3),
      estimatedResidencyBytes: estimateResidency(consumerTextures(scaled)).totalBytes,
    });
  }
  return { basis: "measured" as const, residencyBasis: "estimated" as const, method: "box-downsampled, bilinear back to full size, RMS byte error over RGB", rows };
}

// --- negative controls ------------------------------------------------------------------------------------------------

/**
 * Corrupted copies of the material that each check must reject. A control whose check passes means the check is blind
 * to that fault; the report says so instead of claiming the material is fine.
 */
/** The biased normal fixture: the grass scan's mean slope (shader-lab#42), about 7° of tilt, added to a clean map. */
export const BIASED_SLOPE = [.09, .083] as const;

export function negativeControls(maps: MaterialMaps, declaration: MaterialDeclaration) {
  const size = maps.size;
  const flippedY = maps.normal.slice();
  for (let i = 1; i < flippedY.length; i += 4) flippedY[i] = 255 - flippedY[i]!;
  const notUnit = maps.normal.slice();
  for (let i = 0; i < notUnit.length; i += 4) { notUnit[i] = 128 + ((notUnit[i]! - 128) >> 1); notUnit[i + 1] = 128 + ((notUnit[i + 1]! - 128) >> 1); notUnit[i + 2] = 128 + ((notUnit[i + 2]! - 128) >> 1); }
  // A ramp across the tile: interior steps grow by 96 / size, the wrap edge by 96 — a tile cut from a larger image.
  const ramp = maps.baseColor.slice();
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) for (let c = 0; c < 3; c += 1) {
    const o = (y * size + x) * 4 + c;
    ramp[o] = Math.min(255, Math.max(0, ramp[o]! - 48 + Math.floor(96 * x / size)));
  }
  // The tile rolled by one texel too many stands in for maps that are not the same surface half a tile on.
  const misplaced = new Uint8Array(maps.baseColor.length);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) misplaced.set(maps.baseColor.subarray((y * size + x) * 4, (y * size + x) * 4 + 4), (y * size + (x + size / 2 + 1) % size) * 4);
  const rampMips = mipSeams(ramp, size);
  const controls = [
    { control: "normal green channel flipped (DirectX −Y)", check: "normals", rejected: !normalValidity(flippedY, maps.height, size).pass },
    { control: "normals at half length", check: "normals", rejected: !normalValidity(notUnit, maps.height, size).pass },
    { control: "base colour with a 96-byte ramp across the tile", check: "seams", rejected: !seamSteps(ramp, size).u.pass },
    { control: "the same ramp through the mip chain", check: "mip seams", rejected: !mipSeamsPass(rampMips) },
    { control: "half-tile replay off by one texel", check: "periodicity", rejected: !periodicity(maps.baseColor, misplaced, size).pass },
    { control: "normals with the grass scan's 7° mean slope", check: "mean slope", rejected: !normalMeanSlope(tiltNormalMap(maps.normal, BIASED_SLOPE)).pass },
    { control: "a declaration without its class", check: "declaration", rejected: !checkMaterialDeclaration({ ...declaration, class: undefined }).pass },
  ];
  return { basis: "measured" as const, controls, allRejected: controls.every((c) => c.rejected) };
}

// --- measuring a material ---------------------------------------------------------------------------------------------

export type MaterialInput = { preset: MaterialPreset; recipe?: undefined } | { recipe: MaterialRecipe; preset?: undefined };

export interface MeasuredMaterial {
  maps: MaterialMaps & { masks: Record<string, Uint8Array> };
  shifted: MaterialMaps;
  replayIdentical: boolean;
  timings: { coldMs: number; warmMs: number[]; warmMedianMs: number };
}

const sameBytes = (a: Uint8Array | undefined, b: Uint8Array | undefined) => a === b || (a !== undefined && b !== undefined && a.length === b.length && a.every((v, i) => v === b[i]));

/**
 * Generates the material three times and times each: the first run (cold: the first generation of this input in the
 * worker or process, so it may include JIT warm-up), the half-tile-shifted run the periodicity check needs, and a
 * replay. The shifted run and the replay do the same work and are the warm samples. The replay must give identical
 * bytes in every channel and mask.
 */
export function measureMaterial(input: MaterialInput, { guides = {} }: { guides?: Record<string, LoadedMaterialGuide> } = {}): MeasuredMaterial {
  const size = input.recipe ? input.recipe.base.size : input.preset.size, half = size / 2;
  const run = (offset: readonly [number, number]) => input.recipe ? composeMaterial(input.recipe, { guides, offset }) : { ...generateMaterial(input.preset, { offset }), masks: {} };
  let t = performance.now();
  const maps = run([0, 0]);
  const coldMs = performance.now() - t;
  t = performance.now();
  const shifted = run([half, half]);
  const shiftedMs = performance.now() - t;
  t = performance.now();
  const replay = run([0, 0]);
  const replayMs = performance.now() - t;
  const replayIdentical = MATERIAL_CHANNELS.every((c) => sameBytes(maps[c] as Uint8Array | undefined, replay[c] as Uint8Array | undefined))
    && Object.keys(maps.masks).every((k) => sameBytes(maps.masks[k], replay.masks[k]));
  const warm = [shiftedMs, replayMs].map((ms) => round(ms, 1));
  return { maps, shifted, replayIdentical, timings: { coldMs: round(coldMs, 1), warmMs: warm, warmMedianMs: round((warm[0]! + warm[1]!) / 2, 1) } };
}

// --- the report -------------------------------------------------------------------------------------------------------

const CHANNEL_RGB: Partial<Record<MaterialChannel, number[]>> = { wearMask: [0, 1, 2, 3] };

/**
 * The evidence report of a measured material. `hash` is the platform's SHA-256 (hex). `environment` names where the
 * timings were taken and `generationsBefore` how many generations ran earlier in the same process or worker.
 */
export async function materialEvidence(
  input: MaterialInput, measured: MeasuredMaterial,
  { hash, environment, generationsBefore = 0, declaration: declared }: { hash: Hash; environment: string; generationsBefore?: number; declaration?: MaterialDeclaration },
) {
  const { maps, shifted } = measured, preset = input.recipe ? input.recipe.base : input.preset, size = maps.size;
  const text = (value: unknown) => new TextEncoder().encode(canonicalJson(value));
  const channels: Record<string, string> = {}, masks: Record<string, string> = {};
  for (const channel of MATERIAL_CHANNELS) { const p = maps[channel]; if (p instanceof Uint8Array) channels[channel] = await hash(p); }
  for (const [layer, p] of Object.entries(maps.masks)) masks[layer] = await hash(p);

  const tilingChannels: Record<string, unknown> = {};
  let tilingPass = true;
  for (const channel of MATERIAL_CHANNELS) {
    const p = maps[channel], q = shifted[channel];
    if (!(p instanceof Uint8Array) || !(q instanceof Uint8Array)) continue;
    const exact = periodicity(p, q, size), seams = seamSteps(p, size, CHANNEL_RGB[channel]);
    tilingPass &&= exact.pass;
    tilingChannels[channel] = { periodicity: exact, seams };
  }
  const textures = consumerTextures(preset);
  const mips: Record<string, unknown> = {};
  for (const t of textures) {
    const p = maps[t.channel];
    if (!(p instanceof Uint8Array)) continue;
    let level = p, s = size;
    while (s > t.size) { level = boxDown(level, s); s /= 2; }
    const levels = mipSeams(level, s, CHANNEL_RGB[t.channel]);
    mips[t.channel] = { levels, pass: mipSeamsPass(levels) };
  }
  const normals = normalValidity(maps.normal, maps.height, size);
  // A kit passes its declared class and sampling (#951); otherwise the preset's class defaults stand in, marked as such.
  const declaration = declared ?? presetDeclaration(preset, { heightAlpha: true });
  const declarationCheck = checkMaterialDeclaration(declaration);
  const meanSlope = { ...normalMeanSlope(maps.normal), basis: "measured" as const, method: "slope (x / z, y / z) of the mean decoded normal (byte / 127.5 − 1)" };
  const controls = negativeControls(maps, declaration);
  const deterministic = {
    schema: PROCEDURAL_MATERIAL_EVIDENCE_SCHEMA,
    subject: {
      id: input.recipe ? input.recipe.id : preset.id, kind: input.recipe ? "recipe" : "preset", family: preset.family, size, metresPerTile: preset.metresPerTile,
      presetSha256: await hash(text(preset)), ...(input.recipe ? { recipeSha256: await hash(text(input.recipe)), layers: input.recipe.layers.length } : {}),
    },
    generator: { name: PROCEDURAL_MATERIALS_GENERATOR, version: PROCEDURAL_MATERIALS_VERSION, ...(input.recipe ? { layersVersion: PROCEDURAL_MATERIAL_LAYERS_VERSION } : {}) },
    hashes: { basis: "measured" as const, algorithm: "sha256 of canonical RGBA8, rows top first", channels, ...(Object.keys(masks).length ? { masks } : {}) },
    replay: { basis: "measured" as const, identical: measured.replayIdentical },
    tiling: {
      basis: "measured" as const, method: "regenerated half a tile on, compared with the tile rolled by half (≤ 1 byte, < 0.1 % of values); seam step of the wrap edge beside interior edges",
      channels: tilingChannels, pass: tilingPass,
    },
    normals,
    meanSlope,
    declaration: { basis: "declared" as const, source: declared ? "kit" as const : "class defaults" as const, ...declaration, check: declarationCheck },
    selfSimilarity: { ...selfSimilarity(maps.baseColor, size), use: "render-engine#263 repetition evidence: a duplicate patch is one whose best match elsewhere exceeds tau" },
    mips: { basis: "measured" as const, method: "2×2 box chain to 8² per consumer texture at its shipped size; the KTX2 encoder's chain is measured by the CLI with --ktx2", channels: mips, pass: Object.values(mips).every((m) => (m as { pass: boolean }).pass) },
    residency: estimateResidency(textures),
    resolutions: resolutionComparison(maps, preset),
    controls,
  };
  const pass = deterministic.replay.identical && tilingPass && normals.pass && meanSlope.pass && declarationCheck.pass && deterministic.mips.pass && controls.allRejected;
  return {
    ...deterministic, pass,
    evidenceSha256: await hash(text(deterministic)),
    timings: { basis: "measured" as const, environment, generationsBefore, ...measured.timings, note: "wall-clock on this machine; not part of evidenceSha256" },
    gpu: {
      basis: "not measured here" as const, note: "actual GPU frame and texture costs are render-engine's: match this material by presetSha256 in its report",
      ...RENDER_ENGINE_MATERIAL_BENCH,
    },
  };
}
export type MaterialEvidence = Awaited<ReturnType<typeof materialEvidence>>;
