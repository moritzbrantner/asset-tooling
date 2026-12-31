// CC0 recordings from OpenGameArt and Freesound under short names, for the sound kits of the games (docs/sound-bundles.md).
// Each stays where it was published; a kit's build fetches those it uses. Kenney's packs are in the catalog, and
// src/sound-bundle.ts names them.
import { archiveMember, recipeSources, type SoundBundleRecipe, type SoundCue, type SoundRecording, type SoundSource } from "./sound-bundle.ts";

/** The Freesound ones are the site's public high-quality previews, which need no account and have the recording's own licence. */
export const RECORDINGS: Readonly<Record<string, SoundRecording>> = {
  "opengameart.tree-creak-ogg": {
    title: "Tree Creaking", author: "AntumDeluge", page: "https://opengameart.org/content/tree-creaking",
    url: "https://opengameart.org/sites/default/files/tree_creak_0.ogg", sha256: "465356e0e32e71a5c29fda529a0ac23af7791c62e3bd862e8cb2961eb104e1b1",
  },
  "opengameart.100-cc0-metal-and-wood-sfx": {
    title: "100 CC0 metal and wood SFX", author: "rubberduck", page: "https://opengameart.org/content/100-cc0-metal-and-wood-sfx",
    url: "https://opengameart.org/sites/default/files/100-CC0-wood-metal-SFX.zip", sha256: "be6eba63b03409ac0c77787a956b1503a7c186403d04aef9725c52644a4b7878",
  },
  "opengameart.100-cc0-sfx-2": {
    title: "100 CC0 SFX #2", author: "rubberduck", page: "https://opengameart.org/content/100-cc0-sfx-2",
    url: "https://opengameart.org/sites/default/files/sfx_100_v2.zip", sha256: "0fc61b4494e2e893c0c015ced4877b3f689c7d84a48cb61daecd7ddb52db797b",
  },
  "opengameart.80-cc0-rpg-sfx": {
    title: "80 CC0 RPG SFX", author: "rubberduck", page: "https://opengameart.org/content/80-cc0-rpg-sfx",
    url: "https://opengameart.org/sites/default/files/80-CC0-RPG-SFX_0.zip", sha256: "1c2f06ff4e8563b5b8b745b23cf213c1474142a69bb82bd8f5e10d9b3f7a7bbd",
  },
  "opengameart.75-cc0-breaking-falling-hit-sfx": {
    title: "75 CC0 breaking / falling / hit sfx", author: "rubberduck", page: "https://opengameart.org/content/75-cc0-breaking-falling-hit-sfx",
    url: "https://opengameart.org/sites/default/files/sfx_breaking_and_falling.zip", sha256: "e6ee04d91c5f4d30cfda1260d2c9d1faf96fda36319287215fbd07bcb1a80451",
  },
  "opengameart.male-gruntyelling-sounds": {
    title: "Male Grunt/Yelling sounds", author: "HaelDB", page: "https://opengameart.org/content/male-gruntyelling-sounds",
    url: "https://opengameart.org/sites/default/files/yelling%20sounds.zip", sha256: "e9100a4e3b9dcd146993089970dc6097dcf9935fa4683b196040012bad65d67a",
    licenseNote: "Offered under CC0 and OGA-BY 3.0; used under the CC0 option.",
  },
  "opengameart.horde-war-drums-wav": {
    title: "Horde War Drums loop", author: "William Hector", page: "https://opengameart.org/content/horde-war-drums-loop",
    url: "https://opengameart.org/sites/default/files/horde_war_drums_by_william_hector.wav", sha256: "a4d95514029dd928e5637c3b9edd659b8eaf14fa78d8afb2ab7ec4da064e4417",
  },
  "opengameart.steam-whistle-wav": {
    title: "Steam whistle (steam_whistle)", author: "bart", page: "https://opengameart.org/content/steam-whistle",
    url: "https://opengameart.org/sites/default/files/steam_whistle.wav", sha256: "0c8c1115767140baa19adee9ce131b7b00555cc62907049d1ee918a5aa4ab5d4",
  },
  "opengameart.steam-whistle-shrill-wav": {
    title: "Steam whistle (steamwhistle)", author: "bart", page: "https://opengameart.org/content/steam-whistle",
    url: "https://opengameart.org/sites/default/files/steamwhistle_0.wav", sha256: "7325f18c0c43193f3c1a27b7d8f67173bbb0cff8bd49041e865c71195c27800c",
  },
  "opengameart.100-cc0-sfx": {
    title: "100 CC0 SFX", author: "rubberduck", page: "https://opengameart.org/content/100-cc0-sfx",
    url: "https://opengameart.org/sites/default/files/100-CC0-SFX_0.zip", sha256: "a5c135878c132f1c59cca54e60061c296cd0ac27ad031ca2c41b8cd5cab3c706",
  },
  "opengameart.gunshot-sounds": {
    title: "Gunshot Sounds", author: "Tabasco", page: "https://opengameart.org/content/gunshot-sounds",
    url: "https://opengameart.org/sites/default/files/sounds.zip", sha256: "5b3960083a94e18ee47bc84376615a476debc884b18f25b93ea4b6ab3f278e4f",
  },
  "opengameart.85-short-music-jingles": {
    title: "85 Short music jingles", author: "Kenney (www.kenney.nl)", page: "https://opengameart.org/content/85-short-music-jingles",
    url: "https://opengameart.org/sites/default/files/jingleSounds_Kenney.zip", sha256: "be324b6cf26e35c95c2a344569a2470512819d0246cc81328bef3499de3682e5",
  },
  "opengameart.siren-mp3": {
    title: "Sirens and Alarm Noise", author: "aquinn", page: "https://opengameart.org/content/sirens-and-alarm-noise",
    url: "https://opengameart.org/sites/default/files/siren_0.mp3", sha256: "fabe96ad2116d310b38acc143780e1c47c3cb27227deda13f84ce8e3cfb2248b",
  },
  "opengameart.scrapes": {
    title: "Scrapes", author: "AntumDeluge", page: "https://opengameart.org/content/scrapes",
    url: "https://opengameart.org/sites/default/files/scrapes.zip", sha256: "9598070ddd77ed99e922df1d4472a249624adcd945794d1b6eba88ac77f6a014",
  },
  "opengameart.clock-wind-single-wav": {
    title: "Clock Wind Sounds (singlewind1)", author: "BMacZero", page: "https://opengameart.org/content/clock-wind-sounds",
    url: "https://opengameart.org/sites/default/files/singlewind1.wav", sha256: "05216ac924a8616cb7e7862ab1a8b621c86e201b945eebdc5cdd5130c76c8984",
  },
  "opengameart.ticking-clock": {
    title: "Ticking Clock", author: "AntumDeluge", page: "https://opengameart.org/content/ticking-clock-0",
    url: "https://opengameart.org/sites/default/files/ticking_clock.zip", sha256: "6b42bab0d4cebb7194ff4ae3886e48ceacbabba892e240aaddded11a9226cfe0",
  },
  "opengameart.30-cc0-sfx-loops": {
    title: "30 CC0 SFX loops", author: "rubberduck", page: "https://opengameart.org/content/30-cc0-sfx-loops",
    url: "https://opengameart.org/sites/default/files/sfx_loops.zip", sha256: "9c013474c7e56192a0d1b2840535a1e1d8b93166948d4a9f7136bb6c3d5421cd",
  },
  "opengameart.racing-car-engine-loop-5-wav": {
    title: "racing car engine sound loops (loop_5)", author: "domasx2", page: "https://opengameart.org/content/racing-car-engine-sound-loops",
    url: "https://opengameart.org/sites/default/files/loop_5_0.wav", sha256: "e0c65476764931770e46308dec744a196d8ecf996f8c7675f125805d28609b34",
  },
  "freesound.71739-ogg": {
    title: "Chrysler LHS tire squeal 04", author: "audible-edge", page: "https://freesound.org/people/audible-edge/sounds/71739/",
    url: "https://cdn.freesound.org/previews/71/71739_995351-hq.ogg", sha256: "b77f5e8baf7d7479c1a3f68ac22e28670bace17cc75afde407a403bdf01e762a",
  },
  "freesound.637162-ogg": {
    title: "auto car driving on gravel", author: "kyles", page: "https://freesound.org/people/kyles/sounds/637162/",
    url: "https://cdn.freesound.org/previews/637/637162_612689-hq.ogg", sha256: "a26ca0535b805e657fb721201719dececd62ff90b333ade8a9a2d4ad7d58ebf2",
  },
  "freesound.709951-ogg": {
    title: "Egg frying in pan", author: "Squidems", page: "https://freesound.org/people/Squidems/sounds/709951/",
    url: "https://cdn.freesound.org/previews/709/709951_3199363-hq.ogg", sha256: "a4657c98579ad394eb48de516da553846fa18f156fbd8c3017314eb3b8d9dc91",
  },
  "freesound.554017-ogg": {
    title: "dialogue_mumble_huh", author: "dodrio", page: "https://freesound.org/people/dodrio/sounds/554017/",
    url: "https://cdn.freesound.org/previews/554/554017_1433422-hq.ogg", sha256: "674360e167e6124e1d5ea2b68f8ec9a15683176ffacd0347083a6fc232ece43c",
  },
  "freesound.554018-ogg": {
    title: "dialogue_mumble_heh", author: "dodrio", page: "https://freesound.org/people/dodrio/sounds/554018/",
    url: "https://cdn.freesound.org/previews/554/554018_1433422-hq.ogg", sha256: "0570a55841b048547688ad2108fe572c4456dc8e78fd9f4f1a5a3fe85a301ca5",
  },
  "freesound.554019-ogg": {
    title: "dialogue_mumble_hah", author: "dodrio", page: "https://freesound.org/people/dodrio/sounds/554019/",
    url: "https://cdn.freesound.org/previews/554/554019_1433422-hq.ogg", sha256: "849daf015f4c1ac4844d904ca1e508f74817018c74f070280f752b0e95e6f9bc",
  },
  "freesound.554020-ogg": {
    title: "dialogue_mumble_haeh", author: "dodrio", page: "https://freesound.org/people/dodrio/sounds/554020/",
    url: "https://cdn.freesound.org/previews/554/554020_1433422-hq.ogg", sha256: "4d3d16a9f8ac9853e677d392bdaae093244b2c91f99337b5e2431e0e483aaf31",
  },
  "freesound.554023-ogg": {
    title: "dialogue_mumble_huuh", author: "dodrio", page: "https://freesound.org/people/dodrio/sounds/554023/",
    url: "https://cdn.freesound.org/previews/554/554023_1433422-hq.ogg", sha256: "b50d120de7bbe2ba81ee2ff8c26c495e3e5b42d9c2b393ea488d9ca898ce34e2",
  },
};

const single = (id: string): SoundSource => ({ id, path: RECORDINGS[id]!.url.split("/").pop()! });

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

export const FILES = {
  tickingClock: archiveMember("opengameart.ticking-clock", "clock-1.wav"),
  steamWhistle: single("opengameart.steam-whistle-wav"),
  steamWhistleShrill: single("opengameart.steam-whistle-shrill-wav"),
  treeCreak: single("opengameart.tree-creak-ogg"),
  warDrums: single("opengameart.horde-war-drums-wav"),
  horn: { id: "opengameart.their-coming-horn-ogg", path: "theircoming.ogg" },
  siren: single("opengameart.siren-mp3"),
  clockWind: single("opengameart.clock-wind-single-wav"),
  /** A racing engine's highest loop. Its lowest note is about 76 Hz. */
  racingEngine: single("opengameart.racing-car-engine-loop-5-wav"),
  tyreSqueal: single("freesound.71739-ogg"),
  gravelDrive: single("freesound.637162-ogg"),
  panFrying: single("freesound.709951-ogg"),
  mumbleHuh: single("freesound.554017-ogg"),
  mumbleHeh: single("freesound.554018-ogg"),
  mumbleHah: single("freesound.554019-ogg"),
  mumbleHaeh: single("freesound.554020-ogg"),
  mumbleHuuh: single("freesound.554023-ogg"),
} satisfies Record<string, SoundSource>;

/** The mix fields of a cue; `world` ones are heard from where they happen. */
const effect = { bus: "effects" as const, priority: 50, cooldownMs: 0, pitchJitter: 0 };
export const world = { ...effect, spatial: true };
export const own = { ...effect, spatial: false };

/** A recipe with its origins, in order of first use, and those of them that the build fetches. */
export function gameSounds(recipe: Omit<SoundBundleRecipe, "descriptorSchema" | "origins" | "recordings"> & { cues: readonly SoundCue[] }): SoundBundleRecipe {
  const whole = { ...recipe, descriptorSchema: "sound-bundle-descriptor-v2", origins: [] };
  const origins = [...new Set(recipeSources(whole).map((source) => source.archive ?? source.id))];
  return { ...whole, origins, recordings: Object.fromEntries(origins.flatMap((id) => RECORDINGS[id] ? [[id, RECORDINGS[id]]] : [])) };
}
