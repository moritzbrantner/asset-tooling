// Baked particle flipbooks for Raid Defense's forestry and combat feedback (part of #136, raid-defense#37,
// docs/raid-effects.md): tumbling wood chips and a sawdust puff for a confirmed forest harvest, a small pop for an arrow
// hit and a smoky blast for a cannon hit. They follow the chunky, flat-colour Zoo family that the `raid-forest` kit
// uses (Atlas Decision 3.1.4): each frame is a fixed list of rimmed lines, ellipses and lenses drawn by the shared
// deterministic rasterizer in effect-flipbook-raster.ts. No texel is near white, so nothing flashes under a
// reduced-flash palette. The game owns triggering, placement and lifecycle; these are artwork plus motion presets.
import {
  EFFECT_FLIPBOOK_LAYOUT, type BurstPreset, type Rgb, type Shape, easeOut, rasterizeFlipbookAtlas, rimmed, smoothstep,
} from "./effect-flipbook-raster.ts";

export type RaidEffectKind = "woodChips" | "sawdust" | "arrowImpact" | "cannonImpact";
export const RAID_EFFECT_KINDS: readonly RaidEffectKind[] = ["woodChips", "sawdust", "arrowImpact", "cannonImpact"];
export const RAID_EFFECT_LAYOUT = EFFECT_FLIPBOOK_LAYOUT;

/** A texel whose darkest channel reaches this reads as a white flash. */
export const REDUCED_FLASH_LIMIT = 240;

/** sRGB bytes. The wood follows the Zoo `trunk` and the raid-forest `stump-cut` colours, so chips match the stumps. */
export const RAID_EFFECT_PALETTE = Object.freeze({
  woodChips: { rim: [92, 60, 36] as Rgb, bark: [158, 112, 70] as Rgb, cut: [219, 179, 120] as Rgb, light: [236, 206, 156] as Rgb },
  sawdust: { rim: [168, 138, 98] as Rgb, fill: [204, 178, 134] as Rgb, light: [226, 208, 170] as Rgb },
  arrowImpact: { rim: [150, 92, 36] as Rgb, fill: [240, 184, 82] as Rgb, core: [252, 224, 150] as Rgb, splinter: [219, 179, 120] as Rgb },
  cannonImpact: {
    rim: [78, 70, 64] as Rgb, smoke: [136, 126, 114] as Rgb, light: [172, 164, 150] as Rgb,
    flash: [238, 132, 48] as Rgb, core: [250, 200, 110] as Rgb, debris: [72, 58, 46] as Rgb,
  },
});

/** Which effects a Raid Defense cue layers, each with its own preset (`standard` or `subtle` by the game's setting). */
export type RaidEffectCue = "harvest" | "arrowImpact" | "cannonImpact";
export const RAID_EFFECT_CUES: Readonly<Record<RaidEffectCue, { use: string; effects: readonly RaidEffectKind[] }>> = Object.freeze({
  harvest: { use: "a confirmed forestry harvest step, at the worked forest tile", effects: ["woodChips", "sawdust"] },
  arrowImpact: { use: "an authoritative arrow contact, at the contact point", effects: ["arrowImpact"] },
  cannonImpact: { use: "an authoritative cannon contact, at the contact point on the ground", effects: ["cannonImpact"] },
});

export type RaidEffectRecipe = { kind: RaidEffectKind; description: string; scale: number; presets: { standard: BurstPreset; subtle: BurstPreset } };

const UP: [number, number, number] = [0, 1, 0];
const preset = (p: Partial<BurstPreset> & Pick<BurstPreset, "count" | "lifetime" | "speed">): BurstPreset =>
  ({ emitDuration: 0, direction: UP, spread: Math.PI, gravity: [0, 0, 0], endScale: 1, fadeOut: false, ...p });

/** Presets are BurstPresets in seconds and metres (one Raid Defense cell is 1 m), +Y up; `subtle` is the lighter setting. */
export const RAID_EFFECT_RECIPES: Readonly<Record<RaidEffectKind, RaidEffectRecipe>> = Object.freeze({
  woodChips: {
    kind: "woodChips", scale: 0.1,
    description: "one chunky wood chip, pale cut wood with a bark edge, that tumbles end over end and flips to its bark side",
    presets: {
      standard: preset({ count: 7, lifetime: 0.6, speed: [1.1, 1.9], spread: 0.8, gravity: [0, -8, 0], endScale: 0.8, fadeOut: true }),
      subtle: preset({ count: 3, lifetime: 0.5, speed: [0.9, 1.5], spread: 0.7, gravity: [0, -8, 0], endScale: 0.8, fadeOut: true }),
    },
  },
  sawdust: {
    kind: "sawdust", scale: 0.3,
    description: "a low, wide puff of pale sawdust blobs that spreads sideways, settles a little, thins and fades by the last frame",
    presets: {
      standard: preset({ count: 4, lifetime: 0.6, emitDuration: 0.05, speed: [0.2, 0.5], spread: 1.3, gravity: [0, -0.3, 0], endScale: 1.6 }),
      subtle: preset({ count: 2, lifetime: 0.5, emitDuration: 0.05, speed: [0.15, 0.4], spread: 1.3, gravity: [0, -0.3, 0], endScale: 1.4 }),
    },
  },
  arrowImpact: {
    kind: "arrowImpact", scale: 0.24,
    description: "a small amber hit star with a brown rim that pops, turns a little and shrinks, throwing three short splinters outward",
    presets: {
      standard: preset({ count: 2, lifetime: 0.3, speed: [0.1, 0.35], spread: 0.6, endScale: 1.2 }),
      subtle: preset({ count: 1, lifetime: 0.26, speed: [0, 0], spread: 0, endScale: 1.1 }),
    },
  },
  cannonImpact: {
    kind: "cannonImpact", scale: 0.6,
    description: "an orange flash under a billowing grey-brown smoke cloud of rimmed blobs that rises, spreads and thins, with dark debris thrown out",
    presets: {
      standard: preset({ count: 5, lifetime: 0.8, emitDuration: 0.05, speed: [0.3, 0.9], spread: 1.1, gravity: [0, -0.5, 0], endScale: 1.7 }),
      subtle: preset({ count: 2, lifetime: 0.65, emitDuration: 0.05, speed: [0.25, 0.6], spread: 1.1, gravity: [0, -0.5, 0], endScale: 1.5 }),
    },
  },
});

// --- effects ------------------------------------------------------------------------------------------------------

const C = RAID_EFFECT_LAYOUT.cell / 2;
const fade = (t: number, from: number) => 1 - smoothstep(from, 1, t);

function woodChipsFrame(t: number): Shape[] {
  const { rim, bark, cut, light } = RAID_EFFECT_PALETTE.woodChips, alpha = fade(t, 0.7);
  // One and a half turns in the picture plane while the chip flips once about its long axis: cut face, bark, cut face.
  const angle = 0.4 + 3 * Math.PI * t, flip = Math.cos(2 * Math.PI * t);
  const length = 40, width = 20 * Math.max(0.3, Math.abs(flip)), ux = Math.cos(angle), uy = Math.sin(angle);
  const half = (length - width) / 2;
  const chip: Shape = { type: "line", x0: C - ux * half, y0: C - uy * half, x1: C + ux * half, y1: C + uy * half, width, color: flip >= 0 ? cut : bark, alpha };
  const shapes = rimmed(chip, rim, 1.8);
  if (flip >= 0 && width > 7) {
    // The bark strip along one long edge and a lighter grain line on the cut face.
    const nx = -uy, ny = ux, o = width / 2 - 3.2;
    shapes.push({ type: "line", x0: C - ux * half + nx * o, y0: C - uy * half + ny * o, x1: C + ux * half + nx * o, y1: C + uy * half + ny * o, width: 3, color: bark, alpha });
    shapes.push({ type: "line", x0: C - ux * half * 0.7 - nx * 2, y0: C - uy * half * 0.7 - ny * 2, x1: C + ux * half * 0.5 - nx * 2, y1: C + uy * half * 0.5 - ny * 2, width: 2.2, color: light, alpha });
  }
  return shapes;
}

/** Fixed blob layout of the sawdust puff (offsets and radii in cell pixels at full size): wide and low. */
const SAWDUST_BLOBS = [
  { x: 0, y: 5, r: 11 }, { x: -12, y: 7, r: 8.5 }, { x: 12, y: 7.5, r: 8 }, { x: -5, y: -1, r: 8 }, { x: 6, y: 0, r: 7.5 },
] as const;

function sawdustFrame(t: number): Shape[] {
  const { rim, fill, light } = RAID_EFFECT_PALETTE.sawdust, shapes: Shape[] = [];
  const grow = 0.55 + 0.5 * easeOut(Math.min(1, t / 0.55)), spread = 1 + 0.55 * t, alpha = fade(t, 0.4), thin = smoothstep(0.45, 1, t);
  SAWDUST_BLOBS.forEach((blob, i) => {
    const r = blob.r * grow * (1 - thin * (i === 0 ? 0.35 : 0.6));
    if (r < 1) return;
    const x = C + blob.x * spread, y = C + blob.y + 2 * t;
    shapes.push(...rimmed({ type: "ellipse", x, y, rx: r, ry: r * 0.7, color: fill, alpha }, rim, 1.6));
    shapes.push({ type: "ellipse", x: x - r * 0.25, y: y - r * 0.28, rx: r * 0.42, ry: r * 0.24, color: light, alpha });
  });
  return shapes;
}

/** Three splinters at irregular angles, so the pop does not read as a regular star. */
const SPLINTER_ANGLES = [-2.5, -0.55, 1.35] as const;

function arrowImpactFrame(t: number): Shape[] {
  const { rim, fill, core, splinter } = RAID_EFFECT_PALETTE.arrowImpact, alpha = fade(t, 0.55), shapes: Shape[] = [];
  // The hit star: four broad rimmed points that pop in, overshoot, turn a little and shrink.
  const size = smoothstep(0, 0.15, t + 0.04) * (1.1 - 0.75 * smoothstep(0.15, 1, t)), turn = 0.25 * t;
  if (size > 0.05) {
    for (const a of [turn, Math.PI / 2 + turn]) shapes.push(...rimmed({ type: "lens", x: C, y: C, length: 34 * size, width: 12 * size, angle: a, color: fill, alpha }, rim, 1.6));
    shapes.push({ type: "ellipse", x: C, y: C, rx: 7 * size, ry: 7 * size, color: core, alpha });
  }
  // Splinters: short pale-wood sticks that leave the centre, spin and fade.
  if (t > 0.12) {
    const r = 14 + 8 * easeOut(smoothstep(0.12, 1, t)), length = 9 * (1 - 0.4 * t);
    SPLINTER_ANGLES.forEach((a, i) => {
      const x = C + Math.cos(a) * r, y = C + Math.sin(a) * r, spin = a + (i % 2 ? 1 : -1) * 4 * t, dx = Math.cos(spin) * length / 2, dy = Math.sin(spin) * length / 2;
      shapes.push(...rimmed({ type: "line", x0: x - dx, y0: y - dy, x1: x + dx, y1: y + dy, width: 4, color: splinter, alpha }, rim, 1.1));
    });
  }
  return shapes;
}

/** Fixed smoke-blob layout of the cannon blast (offsets and radii in cell pixels at full size), round and tall. */
const SMOKE_BLOBS = [
  { x: 1, y: 2, r: 12.5 }, { x: -12, y: 7, r: 8.5 }, { x: 12, y: 6, r: 9.5 }, { x: -7, y: -7, r: 10 }, { x: 8, y: -6, r: 8 }, { x: -1, y: -14, r: 6.5 },
] as const;
/** Debris directions (radians, Y down), mostly up and out. */
const DEBRIS = [{ a: -2.6, s: 1 }, { a: -1.9, s: 0.8 }, { a: -1.2, s: 1.1 }, { a: -0.5, s: 0.9 }, { a: 0.3, s: 0.7 }] as const;

function cannonImpactFrame(t: number): Shape[] {
  const p = RAID_EFFECT_PALETTE.cannonImpact, alpha = fade(t, 0.45), shapes: Shape[] = [];
  // Debris first, so the smoke covers it where they meet.
  if (t > 0.05) {
    const k = easeOut(smoothstep(0.05, 0.8, t)), chip = 3.2 * (1 - 0.4 * t), debrisAlpha = fade(t, 0.5);
    for (const { a, s } of DEBRIS) {
      const r = (10 + 17 * k) * s, x = C + Math.cos(a) * r, y = C + Math.sin(a) * r + 10 * t * t;
      shapes.push(...rimmed({ type: "ellipse", x, y, rx: chip, ry: chip * 0.8, angle: a, color: p.debris, alpha: debrisAlpha }, p.rim, 1));
    }
  }
  // Smoke: blobs that swell fast, rise, spread and thin from the outside in.
  const grow = 0.45 + 0.6 * easeOut(Math.min(1, t / 0.5)), spread = 1 + 0.35 * t, thin = smoothstep(0.5, 1, t);
  SMOKE_BLOBS.forEach((blob, i) => {
    const r = blob.r * grow * (1 - thin * (i === 0 ? 0.35 : 0.6));
    if (r < 1) return;
    const x = C + blob.x * spread, y = C + 4 + blob.y * spread - 5 * t;
    shapes.push(...rimmed({ type: "ellipse", x, y, rx: r, ry: r * 0.9, color: p.smoke, alpha }, p.rim, 1.6));
    shapes.push({ type: "ellipse", x: x - r * 0.3, y: y - r * 0.32, rx: r * 0.4, ry: r * 0.28, color: p.light, alpha });
  });
  // The flash: an orange burst and a warm core in the smoke's heart, gone by mid-life.
  const flash = 1 - smoothstep(0, 0.45, t);
  if (flash > 0) {
    // Eight spikes around the core read as a blast rather than a disc.
    for (let k = 0; k < 8; k += 1) {
      const a = 0.2 + (k * Math.PI) / 4, len = (k % 2 ? 15 : 22) * flash, mid = 5 * flash + len / 2;
      shapes.push({ type: "lens", x: C + Math.cos(a) * mid, y: C + 5 + Math.sin(a) * mid * 0.8, length: len, width: 9 * flash, angle: a, color: p.flash, alpha: flash });
    }
    shapes.push({ type: "ellipse", x: C, y: C + 5, rx: 11 * flash + 1, ry: 9 * flash + 1, color: p.flash, alpha: flash });
    shapes.push({ type: "ellipse", x: C, y: C + 5, rx: 7 * flash, ry: 5.5 * flash, color: p.core, alpha: flash });
  }
  return shapes;
}

const FRAMES: Record<RaidEffectKind, (t: number) => Shape[]> = {
  woodChips: woodChipsFrame, sawdust: sawdustFrame, arrowImpact: arrowImpactFrame, cannonImpact: cannonImpactFrame,
};

/** The fully transparent texels keep the effect's outermost colour, so linear filtering never bleeds a dark fringe. */
export const transparentRgb = (kind: RaidEffectKind): Rgb => RAID_EFFECT_PALETTE[kind].rim;

/** The whole atlas: `width × height × 4` straight-alpha sRGB bytes, top row first. */
export const rasterizeRaidEffectAtlas = (kind: RaidEffectKind): Uint8Array => rasterizeFlipbookAtlas(FRAMES[kind], transparentRgb(kind), RAID_EFFECT_LAYOUT);
