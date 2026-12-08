// Alpha-coverage evidence for a vegetation candidate's levels of detail, measured from the levels' own bytes: each level
// is rasterised orthographically from the kit LOD policy's three views, in one frame (LOD0's bounding sphere filling
// ALPHA_COVERAGE_PIXELS), with its cut-out materials alpha-tested against their own textures at full resolution. The
// evidence is each level's covered share of the frame and its overlap (intersection over union) with LOD0's coverage,
// so a reviewer sees whether thinned, grown cards and far shells keep the crown's coverage. KTX2 (Basis) textures are
// transcoded with three's Basis transcoder; another texture format leaves the evidence not captured, never guessed.
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import type { Document, Material, Primitive } from "@gltf-transform/core";
import { LOD_SILHOUETTE } from "../src/kit-lod-policy.js";

/** The frame's edge in pixels: LOD0's bounding sphere fills it. */
export const ALPHA_COVERAGE_PIXELS = 256;
/** [yaw, pitch] degrees, the views the kit LOD policy measures silhouettes from. */
export const ALPHA_COVERAGE_VIEWS = LOD_SILHOUETTE.views;
const KTX2 = "image/ktx2";
const RGBA32 = 13; // basisu transcoder_texture_format::cTFRGBA32

type Vec3 = [number, number, number];
type Alpha = { width: number; height: number; alpha: Uint8Array };
type Frame = { center: Vec3; radius: number };
type Basis = { KTX2File: new (bytes: Uint8Array) => Ktx2File; initializeBasis(): void };
type Ktx2File = {
  isValid(): boolean; startTranscoding(): boolean; getWidth(): number; getHeight(): number; close(): void; delete(): void;
  getImageTranscodedSizeInBytes(level: number, layer: number, face: number, format: number): number;
  transcodeImage(dst: Uint8Array, level: number, layer: number, face: number, format: number, alphaForOpaque: number, c0: number, c1: number): number;
};

let basis: Promise<Basis> | undefined;
function transcoder(): Promise<Basis> {
  basis ??= (async () => {
    const require = createRequire(import.meta.url);
    const factory = require("three/examples/jsm/libs/basis/basis_transcoder.js") as (options: { wasmBinary: Uint8Array }) => Promise<Basis>;
    const wasmBinary = new Uint8Array(await readFile(require.resolve("three/examples/jsm/libs/basis/basis_transcoder.wasm")));
    const module = await factory({ wasmBinary });
    module.initializeBasis();
    return module;
  })();
  return basis;
}

/** A KTX2 image's alpha at its full-resolution level, row 0 at the top (glTF's UV origin). */
async function ktx2Alpha(bytes: Uint8Array): Promise<Alpha> {
  const { KTX2File } = await transcoder();
  const file = new KTX2File(bytes);
  try {
    if (!file.isValid() || !file.startTranscoding()) throw new Error("not a transcodable KTX2 image");
    const width = file.getWidth(), height = file.getHeight();
    const rgba = new Uint8Array(file.getImageTranscodedSizeInBytes(0, 0, 0, RGBA32));
    if (!file.transcodeImage(rgba, 0, 0, 0, RGBA32, 0, -1, -1)) throw new Error("KTX2 transcode failed");
    const alpha = new Uint8Array(width * height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3]!;
    return { width, height, alpha };
  } finally {
    file.close();
    file.delete();
  }
}

/**
 * A KTX2 image's RGBA at the finest mip level whose longest edge is at most `maxEdge` (the smallest level when none
 * is), row 0 at the top. Reading a coarser level instead of downsampling the full one keeps a 2048 px texture's
 * analysis at a few hundred KB (the style conformance check, #994).
 */
export async function ktx2Rgba(bytes: Uint8Array, maxEdge: number): Promise<{ width: number; height: number; rgba: Uint8Array; level: number; fullWidth: number; fullHeight: number }> {
  const { KTX2File } = await transcoder();
  const file = new KTX2File(bytes) as Ktx2File & { getLevels(): number };
  try {
    if (!file.isValid() || !file.startTranscoding()) throw new Error("not a transcodable KTX2 image");
    const fullWidth = file.getWidth(), fullHeight = file.getHeight();
    let level = 0;
    while (level < file.getLevels() - 1 && Math.max(fullWidth >> level, fullHeight >> level) > maxEdge) level += 1;
    const width = Math.max(1, fullWidth >> level), height = Math.max(1, fullHeight >> level);
    const rgba = new Uint8Array(file.getImageTranscodedSizeInBytes(level, 0, 0, RGBA32));
    if (!file.transcodeImage(rgba, level, 0, 0, RGBA32, 0, -1, -1)) throw new Error("KTX2 transcode failed");
    return { width, height, rgba: rgba.subarray(0, width * height * 4), level, fullWidth, fullHeight };
  } finally {
    file.close();
    file.delete();
  }
}

/** How each material covers: always (opaque), or by alpha at a threshold from a texture (or none). */
type Coverage = { threshold: number; factor: number; texture: Alpha | null; texCoord: number } | "opaque";

async function materialCoverage(material: Material | null, cache: Map<string, Alpha>): Promise<Coverage> {
  if (!material || material.getAlphaMode() === "OPAQUE") return "opaque";
  const threshold = material.getAlphaMode() === "MASK" ? material.getAlphaCutoff() : 0.5;
  const factor = material.getBaseColorFactor()[3]!;
  const texture = material.getBaseColorTexture();
  if (!texture) return { threshold, factor, texture: null, texCoord: 0 };
  const bytes = texture.getImage();
  if (!bytes || texture.getMimeType() !== KTX2) throw new Error(`${material.getName()}: base colour texture is ${texture.getMimeType() || "missing"}, not ${KTX2}`);
  const key = createHash("sha256").update(bytes).digest("hex");
  let alpha = cache.get(key);
  if (!alpha) {
    alpha = await ktx2Alpha(bytes);
    cache.set(key, alpha);
  }
  return { threshold, factor, texture: alpha, texCoord: material.getBaseColorTextureInfo()?.getTexCoord() ?? 0 };
}

function worldPositions(document: Document) {
  const out: { primitive: Primitive; positions: Float32Array }[] = [];
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const primitive of mesh.listPrimitives()) {
      if (primitive.getMode() !== 4) continue;
      const source = primitive.getAttribute("POSITION")!;
      const positions = new Float32Array(source.getCount() * 3);
      const p = [0, 0, 0];
      for (let i = 0; i < source.getCount(); i++) {
        source.getElement(i, p);
        positions[i * 3] = m[0] * p[0]! + m[4] * p[1]! + m[8] * p[2]! + m[12];
        positions[i * 3 + 1] = m[1] * p[0]! + m[5] * p[1]! + m[9] * p[2]! + m[13];
        positions[i * 3 + 2] = m[2] * p[0]! + m[6] * p[1]! + m[10] * p[2]! + m[14];
      }
      out.push({ primitive, positions });
    }
  }
  return out;
}

/** LOD0's bounding box centre and half diagonal, as the kit descriptors state a bounding sphere. */
function frameOf(document: Document): Frame {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const { positions } of worldPositions(document)) {
    for (let i = 0; i < positions.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k]!, positions[i + k]!);
        max[k] = Math.max(max[k]!, positions[i + k]!);
      }
    }
  }
  const center = [0, 1, 2].map((k) => (min[k]! + max[k]!) / 2) as Vec3;
  return { center, radius: Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2 };
}

/** Screen axes for a [yaw, pitch] view: right and up, perpendicular to the view direction (glTF +Y up). */
function axes([yaw, pitch]: readonly number[]) {
  const y = (yaw! * Math.PI) / 180, p = (pitch! * Math.PI) / 180;
  const forward: Vec3 = [Math.sin(y) * Math.cos(p), -Math.sin(p), Math.cos(y) * Math.cos(p)];
  const right: Vec3 = [Math.cos(y), 0, -Math.sin(y)];
  const up: Vec3 = [
    forward[1] * right[2] - forward[2] * right[1],
    forward[2] * right[0] - forward[0] * right[2],
    forward[0] * right[1] - forward[1] * right[0],
  ];
  return { right, up };
}

/** One level's covered pixels from one view, in `frame`. */
async function coverageMask(document: Document, view: readonly number[], frame: Frame, cache: Map<string, Alpha>) {
  const n = ALPHA_COVERAGE_PIXELS;
  const mask = new Uint8Array(n * n);
  const { right, up } = axes(view);
  const scale = n / (2 * frame.radius);
  for (const { primitive, positions } of worldPositions(document)) {
    const coverage = await materialCoverage(primitive.getMaterial(), cache);
    const uvs = coverage === "opaque" ? null : primitive.getAttribute(`TEXCOORD_${coverage.texCoord}`);
    const colour = primitive.getAttribute("COLOR_0");
    const count = positions.length / 3;
    const sx = new Float32Array(count), sy = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const dx = positions[i * 3]! - frame.center[0], dy = positions[i * 3 + 1]! - frame.center[1], dz = positions[i * 3 + 2]! - frame.center[2];
      sx[i] = (dx * right[0] + dy * right[1] + dz * right[2]) * scale + n / 2;
      sy[i] = n / 2 - (dx * up[0] + dy * up[1] + dz * up[2]) * scale;
    }
    const indices = primitive.getIndices()?.getArray() ?? Uint32Array.from({ length: count }, (_, i) => i);
    const uv0 = [0, 0], uv1 = [0, 0], uv2 = [0, 0], c = [1, 1, 1, 1];
    const vertexAlpha = (i: number) => {
      if (!colour || colour.getType() !== "VEC4") return 1;
      colour.getElement(i, c);
      return c[3]!;
    };
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t]!, b = indices[t + 1]!, d = indices[t + 2]!;
      const area = (sx[b]! - sx[a]!) * (sy[d]! - sy[a]!) - (sy[b]! - sy[a]!) * (sx[d]! - sx[a]!);
      if (Math.abs(area) < 1e-9) continue;
      const x0 = Math.max(0, Math.floor(Math.min(sx[a]!, sx[b]!, sx[d]!))), x1 = Math.min(n - 1, Math.ceil(Math.max(sx[a]!, sx[b]!, sx[d]!)));
      const y0 = Math.max(0, Math.floor(Math.min(sy[a]!, sy[b]!, sy[d]!))), y1 = Math.min(n - 1, Math.ceil(Math.max(sy[a]!, sy[b]!, sy[d]!)));
      if (uvs) {
        uvs.getElement(a, uv0);
        uvs.getElement(b, uv1);
        uvs.getElement(d, uv2);
      }
      const alphas = coverage === "opaque" ? null : [vertexAlpha(a), vertexAlpha(b), vertexAlpha(d)];
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const cell = py * n + px;
          if (mask[cell]) continue;
          const x = px + 0.5, y = py + 0.5;
          const w1 = ((x - sx[a]!) * (sy[d]! - sy[a]!) - (y - sy[a]!) * (sx[d]! - sx[a]!)) / area;
          const w2 = ((sx[b]! - sx[a]!) * (y - sy[a]!) - (sy[b]! - sy[a]!) * (x - sx[a]!)) / area;
          const w0 = 1 - w1 - w2;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          if (coverage === "opaque") {
            mask[cell] = 1;
            continue;
          }
          let alpha = coverage.factor * (w0 * alphas![0]! + w1 * alphas![1]! + w2 * alphas![2]!);
          if (coverage.texture && uvs) {
            const u = w0 * uv0[0]! + w1 * uv1[0]! + w2 * uv2[0]!, v = w0 * uv0[1]! + w1 * uv1[1]! + w2 * uv2[1]!;
            const { width, height } = coverage.texture;
            const tx = Math.min(width - 1, Math.max(0, Math.floor((u - Math.floor(u)) * width)));
            const ty = Math.min(height - 1, Math.max(0, Math.floor((v - Math.floor(v)) * height)));
            alpha *= coverage.texture.alpha[ty * width + tx]! / 255;
          }
          if (alpha >= coverage.threshold) mask[cell] = 1;
        }
      }
    }
  }
  return mask;
}

const round4 = (value: number) => Number(value.toFixed(4));

/** Whether `levels` can be measured: more than LOD0 and some geometry. */
export function measurableAlphaCoverage(levels: Document[]) {
  return levels.length > 1 && levels[0]!.getRoot().listMeshes().some((mesh) => mesh.listPrimitives().length > 0);
}

/**
 * Each level's covered share of the frame from every view, its mean against LOD0's, and its overlap with LOD0's
 * coverage. `captured` is false (with the reason) when a cut-out texture cannot be read.
 */
export async function alphaCoverage(levels: Document[]): Promise<{ content: unknown; summary: string; captured: boolean }> {
  const frame = frameOf(levels[0]!);
  const cache = new Map<string, Alpha>();
  const rule = `Each level rasterised orthographically from [yaw, pitch] views ${JSON.stringify(ALPHA_COVERAGE_VIEWS)} in LOD0's frame `
    + `(its bounding sphere filling ${ALPHA_COVERAGE_PIXELS} px), cut-out materials alpha-tested at their own cutoff against the base colour `
    + "texture's full-resolution alpha times the factor and vertex alpha; coverage is the covered share of the frame, iou the overlap with LOD0's.";
  let masks: Uint8Array[][];
  try {
    masks = [];
    for (const level of levels) {
      const perView: Uint8Array[] = [];
      for (const view of ALPHA_COVERAGE_VIEWS) perView.push(await coverageMask(level, view, frame, cache));
      masks.push(perView);
    }
  } catch (error) {
    const reason = `alpha-coverage across ${levels.length} levels: ${(error as Error).message}`;
    return { content: { key: "alpha-coverage", levels: levels.length, captured: false, reason }, summary: reason, captured: false };
  }
  const total = ALPHA_COVERAGE_PIXELS * ALPHA_COVERAGE_PIXELS;
  const share = (mask: Uint8Array) => mask.reduce((sum, value) => sum + value, 0) / total;
  const iou = (a: Uint8Array, b: Uint8Array) => {
    let both = 0, either = 0;
    for (let i = 0; i < a.length; i++) {
      both += a[i]! & b[i]!;
      either += a[i]! | b[i]!;
    }
    return either ? both / either : 1;
  };
  const lod0 = masks[0]!.map(share);
  const lod0Mean = lod0.reduce((s, v) => s + v, 0) / lod0.length;
  const rows = masks.map((views, level) => {
    const coverage = views.map(share);
    const mean = coverage.reduce((s, v) => s + v, 0) / coverage.length;
    return {
      level, coverage: coverage.map(round4), meanCoverage: round4(mean), ofLod0: lod0Mean ? round4(mean / lod0Mean) : null,
      iou: level ? views.map((mask, v) => round4(iou(mask, masks[0]![v]!))) : null,
    };
  });
  const summary = `alpha coverage from ${ALPHA_COVERAGE_VIEWS.length} views at ${ALPHA_COVERAGE_PIXELS} px: LOD0 ${round4(lod0Mean)} of the frame; `
    + rows.slice(1).map((row) => `lod${row.level} ${row.ofLod0}× LOD0 (IoU ${Math.min(...row.iou!).toFixed(2)}–${Math.max(...row.iou!).toFixed(2)})`).join(", ");
  return {
    content: { key: "alpha-coverage", rule, pixels: ALPHA_COVERAGE_PIXELS, views: ALPHA_COVERAGE_VIEWS, frame: { center: frame.center.map(round4), radius: round4(frame.radius) }, levels: rows },
    summary, captured: true,
  };
}
