// Build Raid Defense's baked forestry and combat flipbooks (part of #136, raid-defense#37, docs/raid-effects.md) from
// the deterministic 2D recipe in src/raid-effect-flipbooks.ts:
//   bun scripts/build-raid-effects.ts --out <directory>
// Each effect is one 256×256 atlas PNG (4×4 cells of 64 px, 16 frames), exported as a static-glb-png-v1 package and
// packed to <directory>/raid-effects.tar (+ .sha256), next to the raid-effects-descriptor-v1
// (<directory>/raid-effects.descriptor.json) carrying each atlas layout, its BurstPresets and the cue mapping,
// lineage.json, export.ref.json and review boards under <directory>/review/.
import { burstPresetErrors, checkerboard } from "../src/effect-flipbook-raster.ts";
import { buildEffectFlipbookRelease } from "../src/effect-flipbook-release.ts";
import {
  RAID_EFFECT_CUES, RAID_EFFECT_KINDS, RAID_EFFECT_LAYOUT, RAID_EFFECT_RECIPES, rasterizeRaidEffectAtlas, transparentRgb, type RaidEffectKind,
} from "../src/raid-effect-flipbooks.ts";

export const RAID_EFFECTS_DESCRIPTOR_SCHEMA = "raid-effects-descriptor-v1";
export const RAID_EFFECTS_DESCRIPTOR_FILE = "raid-effects.descriptor.json";
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const RAID_EFFECTS_RELEASE = "raid-effects";
export const RAID_EFFECT_VARIANT = "raid";
/** Bundle keys are lowercase tokens: `woodChips` ships as `wood-chips.flipbook`. */
export const raidEffectName = (kind: RaidEffectKind) => kind.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
export const raidEffectKey = (kind: RaidEffectKind) => `${raidEffectName(kind)}.flipbook`;

/** Review backgrounds: checkerboard, Raid Defense's grass cell (#263129) and its occupied earth cell (#3f372e). */
const REVIEW_BACKGROUNDS = [checkerboard, () => [38, 49, 41], () => [63, 55, 46]];

export async function buildRaidEffects({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const { cell, columns, rows, frameCount, width, height, filter } = RAID_EFFECT_LAYOUT;
  const parts = RAID_EFFECT_KINDS.map((kind) => {
    const recipe = RAID_EFFECT_RECIPES[kind];
    for (const [name, preset] of Object.entries(recipe.presets)) {
      const errors = burstPresetErrors(preset);
      if (errors.length) throw new Error(`${kind}/${name} preset: ${errors.join("; ")}`);
    }
    log(`bake ${kind} flipbook (${columns}×${rows}, ${frameCount} frames)`);
    return {
      name: raidEffectName(kind), key: raidEffectKey(kind), variant: RAID_EFFECT_VARIANT, layout: RAID_EFFECT_LAYOUT,
      pixels: rasterizeRaidEffectAtlas(kind), reviewBackgrounds: REVIEW_BACKGROUNDS,
      describe: (png: { sha256: string; byteLength: number }) => ({
        key: raidEffectKey(kind), variant: RAID_EFFECT_VARIANT, role: raidEffectName(kind), description: recipe.description,
        atlas: { width, height, columns, rows, frameCount, filter, cell, colorSpace: "srgb", alpha: "straight", rowOrder: "top-first", transparentRgb: [...transparentRgb(kind)] },
        png, scale: recipe.scale, presets: recipe.presets,
      }),
    };
  });
  const cues = Object.fromEntries(Object.entries(RAID_EFFECT_CUES).map(([cue, { use, effects }]) => [cue, { use, effects: effects.map(raidEffectKey) }]));
  return buildEffectFlipbookRelease({
    outDir, release: RAID_EFFECTS_RELEASE, recipeSource: "src/raid-effect-flipbooks.ts", descriptorFile: RAID_EFFECTS_DESCRIPTOR_FILE, parts, log,
    descriptor: (effects) => ({
      schema: RAID_EFFECTS_DESCRIPTOR_SCHEMA, units: { time: "second", distance: "metre" }, up: "+Y",
      playback: { loop: false, frameTime: "(k + 0.5) / frameCount", lastFrame: "blank" }, reducedMotion: "omit", cues, effects,
    }),
  });
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== "--out") {
    console.error("Usage: bun scripts/build-raid-effects.ts --out <directory>");
    process.exit(2);
  }
  try {
    const result = await buildRaidEffects({ outDir: args[1]!, log: (line) => console.error(`[raid-effects] ${line}`) });
    console.log(JSON.stringify({ bundle: result.bundleDir, tar: result.tar, tarSha256: result.tarSha256, tarByteLength: result.tarByteLength, descriptor: result.descriptorPath, reviews: result.reviews, exportRef: result.exportRef }, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exit(1);
  }
}
