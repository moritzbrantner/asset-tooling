// The CC0 recordings shared by the sound sets of Siege, Railhead, Dustline, Shade, Race Master and Household
// (docs/game-sounds.md): OpenGameArt packs and single files under short names. All are registered in the catalog.
import { archiveMember, recipeSources, type SoundBundleRecipe, type SoundCue, type SoundSource } from "./sound-bundle.ts";

const single = (id: string, path: string): SoundSource => ({ id, path });

// rubberduck's packs.
export const sfx = (name: string) => archiveMember("opengameart.100-cc0-sfx", `${name}.ogg`);
export const sfx2 = (name: string) => archiveMember("opengameart.100-cc0-sfx-2", `sfx100v2_${name}.ogg`);
export const metalWood = (name: string) => archiveMember("opengameart.100-cc0-metal-and-wood-sfx", `${name}.ogg`);
export const rpgSfx = (name: string) => archiveMember("opengameart.80-cc0-rpg-sfx", `${name}.ogg`);
export const breaking = (name: string) => archiveMember("opengameart.75-cc0-breaking-falling-hit-sfx", `bfh1_${name}.ogg`);
export const loops = (name: string) => archiveMember("opengameart.30-cc0-sfx-loops", `${name}.ogg`);

/** Kenney's jingles as OpenGameArt hosts them, for example `STEEL10`. */
export const jingle = (name: string) => {
  const folder = `jingles_${name.replace(/\d+$/, "")}`;
  return archiveMember("opengameart.85-short-music-jingles", `OGG/${folder}/jingles_${name}.ogg`);
};
export const yell = (name: string) => archiveMember("opengameart.male-gruntyelling-sounds", `yelling sounds/${name}.wav`);
export const gunshot = (name: string) => archiveMember("opengameart.gunshot-sounds", `sounds/${name}.wav`);
export const scrape = (number: number) => archiveMember("opengameart.scrapes", `scrape-${number}.wav`);
export const tickingClock = archiveMember("opengameart.ticking-clock", "clock-1.wav");
/** domasx2's loops of a racing engine, 0 to 5. The lowest note of loop 5 is about 76 Hz. */
export const racingEngine = (index: number) =>
  single(`opengameart.racing-car-engine-loop-${index}-wav`, index === 0 ? "loop_0.wav" : `loop_${index}_0.wav`);

export const FILES = {
  steamWhistle: single("opengameart.steam-whistle-wav", "steam_whistle.wav"),
  steamWhistleShrill: single("opengameart.steam-whistle-shrill-wav", "steamwhistle_0.wav"),
  treeCreak: single("opengameart.tree-creak-ogg", "tree_creak_0.ogg"),
  warDrums: single("opengameart.horde-war-drums-wav", "horde_war_drums_by_william_hector.wav"),
  horn: single("opengameart.their-coming-horn-ogg", "theircoming.ogg"),
  siren: single("opengameart.siren-mp3", "siren_0.mp3"),
  clockWind: single("opengameart.clock-wind-single-wav", "singlewind1.wav"),
  tyreSqueal: single("freesound.71739-ogg", "71739_995351-hq.ogg"),
  gravelDrive: single("freesound.637162-ogg", "637162_612689-hq.ogg"),
  panFrying: single("freesound.709951-ogg", "709951_3199363-hq.ogg"),
  mumbleHuh: single("freesound.554017-ogg", "554017_1433422-hq.ogg"),
  mumbleHeh: single("freesound.554018-ogg", "554018_1433422-hq.ogg"),
  mumbleHah: single("freesound.554019-ogg", "554019_1433422-hq.ogg"),
  mumbleHaeh: single("freesound.554020-ogg", "554020_1433422-hq.ogg"),
  mumbleHuuh: single("freesound.554023-ogg", "554023_1433422-hq.ogg"),
} satisfies Record<string, SoundSource>;

/** The mix fields of a cue; `spatial` ones are heard from where they happen. */
const effect = { bus: "effects" as const, priority: 50, cooldownMs: 0, pitchJitter: 0 };
export const world = { ...effect, spatial: true };
export const own = { ...effect, spatial: false };

/** A recipe whose origins are the archives and files its cues use, in order of first use. */
export function gameSounds(recipe: Omit<SoundBundleRecipe, "descriptorSchema" | "origins"> & { cues: readonly SoundCue[] }): SoundBundleRecipe {
  const whole = { ...recipe, descriptorSchema: "sound-bundle-descriptor-v2", origins: [] };
  return { ...whole, origins: [...new Set(recipeSources(whole).map((source) => source.archive ?? source.id))] };
}
