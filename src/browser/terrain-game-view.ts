// Gameplay-scale preview of the terrain workbench (#881, docs/terrain-workbench.md#materials-and-game-camera): the
// stitched patch grid seen from the Greyhaven game camera (12 m behind and above the player, 0.42 rad pitch, 50°
// vertical field of view), with the grass/dirt/rock weights blending the Material Studio presets' base colour at world
// X/Z. A CPU ray march over the stitched heights, so it needs no GPU and gives the same image everywhere. It is a
// review picture of the recipe, not the game's renderer. No DOM access, so tests import it directly.
import type { TerrainMaterialSlot } from "../terrain-material-transitions.js";
import type { TerrainPatchRecipe, Vec2 } from "../terrain-patch-recipes.js";

/** The patches' heights (metres) and weights stitched into one grid, +X columns and +Z rows. */
export type TerrainField = { spanX: number; spanZ: number; x0: number; z0: number; spacing: number; heights: Float32Array; weights?: Uint8Array | undefined };

/** Stitches the 2×2 grid on its shared edges; `weights` only when every patch has them. */
export function stitchTerrainField(recipe: TerrainPatchRecipe, patches: readonly { patch: Vec2; heights: Uint16Array; weights?: Uint8Array | undefined }[]): TerrainField {
  const [w, d] = recipe.samples, spanX = 2 * (w - 1) + 1, spanZ = 2 * (d - 1) + 1;
  const heights = new Float32Array(spanX * spanZ), withWeights = patches.every((p) => p.weights), weights = withWeights ? new Uint8Array(spanX * spanZ * 4) : undefined;
  for (const patch of patches) {
    const ox = (patch.patch[0] + 1) * (w - 1), oz = (patch.patch[1] + 1) * (d - 1);
    for (let j = 0; j < d; j += 1) for (let i = 0; i < w; i += 1) {
      const k = (oz + j) * spanX + ox + i;
      heights[k] = recipe.height.min + patch.heights[j * w + i]! * recipe.height.precision;
      if (weights) weights.set(patch.weights!.subarray((j * w + i) * 4, (j * w + i) * 4 + 4), k * 4);
    }
  }
  return { spanX, spanZ, x0: recipe.origin[0] - (w - 1) * recipe.sampleSpacing, z0: recipe.origin[1] - (d - 1) * recipe.sampleSpacing, spacing: recipe.sampleSpacing, heights, weights };
}

/** Bilinear height at world X/Z, clamped to the field. */
export function fieldHeight(f: TerrainField, x: number, z: number): number {
  const u = Math.min(f.spanX - 1, Math.max(0, (x - f.x0) / f.spacing)), v = Math.min(f.spanZ - 1, Math.max(0, (z - f.z0) / f.spacing));
  const i = Math.min(f.spanX - 2, Math.floor(u)), j = Math.min(f.spanZ - 2, Math.floor(v)), fu = u - i, fv = v - j, h = f.heights, s = f.spanX;
  const top = h[j * s + i]! + (h[j * s + i + 1]! - h[j * s + i]!) * fu, bottom = h[(j + 1) * s + i]! + (h[(j + 1) * s + i + 1]! - h[(j + 1) * s + i]!) * fu;
  return top + (bottom - top) * fv;
}

/** A material's preview texture: its sRGB base colour as a box-filtered mip chain, one repeat per `metresPerTile`. */
export type TerrainMaterialTexture = { metresPerTile: number; levels: { size: number; linear: Float32Array }[]; mean: [number, number, number] };

const toLinear = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const SRGB_TO_LINEAR = Float32Array.from({ length: 256 }, (_, c) => toLinear(c));
const toSrgb = (v: number) => { const c = Math.min(1, Math.max(0, v)); return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255); };

/** Builds the mip chain of a square RGBA8 sRGB base colour map (as `generateMaterial` returns it). */
export function terrainMaterialTexture(size: number, baseColor: Uint8Array, metresPerTile: number): TerrainMaterialTexture {
  let linear = new Float32Array(size * size * 3);
  for (let k = 0; k < size * size; k += 1) for (let c = 0; c < 3; c += 1) linear[k * 3 + c] = SRGB_TO_LINEAR[baseColor[k * 4 + c]!]!;
  const levels = [{ size, linear }];
  for (let s = size; s > 1;) {
    const half = s >> 1, next = new Float32Array(half * half * 3);
    for (let j = 0; j < half; j += 1) for (let i = 0; i < half; i += 1) for (let c = 0; c < 3; c += 1) {
      const at = (x: number, y: number) => linear[(y * s + x) * 3 + c]!;
      next[(j * half + i) * 3 + c] = (at(2 * i, 2 * j) + at(2 * i + 1, 2 * j) + at(2 * i, 2 * j + 1) + at(2 * i + 1, 2 * j + 1)) / 4;
    }
    levels.push({ size: half, linear: next });
    linear = next; s = half;
  }
  const last = levels[levels.length - 1]!.linear;
  return { metresPerTile, levels, mean: [last[0]!, last[1]!, last[2]!] };
}

function sampleTexture(t: TerrainMaterialTexture, x: number, z: number, texelsPerPixel: number, out: number[], weight: number) {
  const level = t.levels[Math.min(t.levels.length - 1, Math.max(0, Math.floor(Math.log2(Math.max(1, texelsPerPixel)))))]!;
  const n = level.size, u = x / t.metresPerTile, v = z / t.metresPerTile;
  const i = ((Math.floor((u - Math.floor(u)) * n) % n) + n) % n, j = ((Math.floor((v - Math.floor(v)) * n) % n) + n) % n, k = (j * n + i) * 3;
  out[0]! += level.linear[k]! * weight; out[1]! += level.linear[k + 1]! * weight; out[2]! += level.linear[k + 2]! * weight;
}

/** Bilinear grass/dirt/rock weights (0..1) at world X/Z, as a splat map is interpolated on the GPU. */
export function fieldWeights(f: TerrainField, x: number, z: number): [number, number, number] {
  const w = f.weights!, u = Math.min(f.spanX - 1, Math.max(0, (x - f.x0) / f.spacing)), v = Math.min(f.spanZ - 1, Math.max(0, (z - f.z0) / f.spacing));
  const i = Math.min(f.spanX - 2, Math.floor(u)), j = Math.min(f.spanZ - 2, Math.floor(v)), fu = u - i, fv = v - j, s = f.spanX;
  const out: [number, number, number] = [0, 0, 0];
  for (const [di, dj, k] of [[0, 0, (1 - fu) * (1 - fv)], [1, 0, fu * (1 - fv)], [0, 1, (1 - fu) * fv], [1, 1, fu * fv]] as const) {
    const at = ((j + dj) * s + i + di) * 4;
    out[0] += w[at]! * k / 255; out[1] += w[at + 1]! * k / 255; out[2] += w[at + 2]! * k / 255;
  }
  return out;
}

/** The game camera: orbiting `focus` (world X/Z) at `distance` metres, `pitch` radians down, `yaw` radians around +Y. */
export type TerrainCamera = { focus: Vec2; yaw: number; distance: number; pitch: number; fovDegrees: number; targetHeight: number };
/** The Greyhaven game camera (docs/style-references, review/terrain-patches/game.jpg). */
export const GREYHAVEN_CAMERA: Omit<TerrainCamera, "focus" | "yaw"> = { distance: 12, pitch: 0.42, fovDegrees: 50, targetHeight: 1.2 };

const SKY: [number, number, number] = [0.42, 0.55, 0.72];
const SUN = (() => { const s = [-0.45, 0.75, -0.48]; const n = Math.hypot(...s); return s.map((c) => c / n) as [number, number, number]; })();

/**
 * Renders the field from the camera into RGBA8. With weights and textures it blends the three materials; without, it
 * shades a neutral ground. Rays march at a step bounded by the height above the ground, then refine by bisection.
 */
export function renderTerrainGameView(f: TerrainField, textures: Partial<Record<TerrainMaterialSlot, TerrainMaterialTexture>> | undefined,
  camera: TerrainCamera, width: number, height: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(width * height * 4);
  const [fx, fz] = camera.focus, target = [fx, fieldHeight(f, fx, fz) + camera.targetHeight, fz];
  const back = [Math.sin(camera.yaw) * Math.cos(camera.pitch), Math.sin(camera.pitch), Math.cos(camera.yaw) * Math.cos(camera.pitch)];
  const eye = target.map((c, i) => c + back[i]! * camera.distance);
  const forward = back.map((c) => -c), right = [Math.cos(camera.yaw), 0, -Math.sin(camera.yaw)];
  const up = [right[1]! * forward[2]! - right[2]! * forward[1]!, right[2]! * forward[0]! - right[0]! * forward[2]!, right[0]! * forward[1]! - right[1]! * forward[0]!];
  const tanY = Math.tan(camera.fovDegrees * Math.PI / 360), tanX = tanY * width / height, pixelAngle = 2 * tanY / height;
  const slots = ["grass", "dirt", "rock"] as const, ready = textures && f.weights && slots.every((slot) => textures[slot]);
  const xMax = f.x0 + (f.spanX - 1) * f.spacing, zMax = f.z0 + (f.spanZ - 1) * f.spacing, maxT = 400;
  const colour = [0, 0, 0];
  for (let py = 0; py < height; py += 1) for (let px = 0; px < width; px += 1) {
    const sx = ((px + 0.5) / width * 2 - 1) * tanX, sy = (1 - (py + 0.5) / height * 2) * tanY;
    let dx = forward[0]! + right[0]! * sx + up[0]! * sy, dy = forward[1]! + right[1]! * sx + up[1]! * sy, dz = forward[2]! + right[2]! * sx + up[2]! * sy;
    const length = Math.hypot(dx, dy, dz); dx /= length; dy /= length; dz /= length;
    let t = 0.1, previous = t, hit = -1;
    while (t < maxT) {
      const x = eye[0]! + dx * t, z = eye[2]! + dz * t;
      if ((x < f.x0 && dx <= 0) || (x > xMax && dx >= 0) || (z < f.z0 && dz <= 0) || (z > zMax && dz >= 0)) break;
      const above = eye[1]! + dy * t - fieldHeight(f, x, z);
      if (above <= 0) {
        let lo = previous, hi = t;
        for (let b = 0; b < 8; b += 1) {
          const mid = (lo + hi) / 2;
          if (eye[1]! + dy * mid - fieldHeight(f, eye[0]! + dx * mid, eye[2]! + dz * mid) > 0) lo = mid; else hi = mid;
        }
        hit = hi;
        break;
      }
      previous = t;
      t += Math.min(4, Math.max(0.04, above * 0.35));
    }
    const k = (py * width + px) * 4;
    if (hit < 0) {
      const glow = 1 - Math.max(0, dy);
      out.set([toSrgb(SKY[0] + 0.25 * glow * glow), toSrgb(SKY[1] + 0.2 * glow * glow), toSrgb(SKY[2] + 0.1 * glow * glow), 255], k);
      continue;
    }
    const x = eye[0]! + dx * hit, z = eye[2]! + dz * hit, e = f.spacing;
    const nx = -(fieldHeight(f, x + e, z) - fieldHeight(f, x - e, z)) / (2 * e), nz = -(fieldHeight(f, x, z + e) - fieldHeight(f, x, z - e)) / (2 * e);
    const nl = Math.hypot(nx, 1, nz), lambert = Math.max(0, (nx * SUN[0] + SUN[1] + nz * SUN[2]) / nl), light = 0.28 + 0.9 * lambert;
    colour[0] = colour[1] = colour[2] = 0;
    if (ready) {
      const weights = fieldWeights(f, x, z), cosine = Math.max(0.15, Math.abs(dx * nx / nl + dy / nl + dz * nz / nl));
      slots.forEach((slot, i) => {
        const texture = textures[slot]!, footprint = hit * pixelAngle / cosine * texture.levels[0]!.size / texture.metresPerTile;
        if (weights[i]! > 0.002) sampleTexture(texture, x, z, footprint, colour, weights[i]!);
      });
    } else colour[0] = 0.18, colour[1] = 0.2, colour[2] = 0.12;
    const fog = 1 - Math.exp(-Math.max(0, hit - 20) / 220);
    out.set([0, 1, 2].map((c) => toSrgb(colour[c]! * light * (1 - fog) + SKY[c]! * fog)).concat(255), k);
  }
  return out;
}
