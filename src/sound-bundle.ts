// The shared sound bundle recipe (docs/sound-bundles.md): a bundle is data. It names every cue, its clip variants
// and, per clip, the catalog source(s) it is made from, plus the trim, fade and peak rules they all follow. The
// builder (src/sound-bundle-build.ts) turns a recipe into a packed release; src/combat-sounds.ts,
// the recipes are in the repositories of the games and of moenarch-games/kit-effects. The frame arithmetic for trimming,
// looping and gain lives here, as pure integer functions, so tests can check it without FFmpeg or hydrated sources.

/** How every clip of a bundle is trimmed, faded and normalised. Clips are mono, 16-bit PCM WAV. */
export type SoundRules = {
  sampleRate: number;
  /** The normalised peak as a sample value, and the dBFS figure the descriptor states for it. */
  peakTarget: number; peakTargetDbfs: number;
  /** Onset: the first sample at or above peak / onsetDivisor. */
  onsetDivisor: number;
  /** Tail: the last sample at or above peak / tailDivisor. */
  tailDivisor: number;
  /** Kept before the onset, and after the last audible sample. */
  prerollMs: number; tailPadMs: number;
  /** Click-free edges; `cutFadeOutMs` replaces `fadeOutMs` when the clip is cut at its cue's maximum. */
  fadeInMs: number; fadeOutMs: number; cutFadeOutMs: number;
};

/**
 * The default rules: 44.1 kHz; a peak of round(32767 × 10^(−3/20)), about −3 dBFS; an onset about −30 dB and a tail
 * about −48 dB below the peak; and a transient that starts within 5 ms of the clip start.
 */
export const SOUND_RULES: SoundRules = {
  sampleRate: 44_100, peakTarget: 23_197, peakTargetDbfs: -3, onsetDivisor: 32, tailDivisor: 256,
  prerollMs: 2, tailPadMs: 10, fadeInMs: 1, fadeOutMs: 5, cutFadeOutMs: 30,
};
/** Gain is applied as numerator / 10000 (audio.gain@1 caps the denominator at 10000). */
const GAIN_DENOMINATOR = 10_000;

/** A catalog source: a member of an archive, or (archive undefined) a single file source. */
export type SoundSource = { id: string; archive?: string; path: string };
/**
 * One input of a clip: a source, or its `regionMs` span [start, end) when a longer recording holds several sounds,
 * placed at `offsetMs` and scaled by gain[0] / gain[1] before mixing. A `rate` runs it that many times as fast and so as
 * much higher, as a tape does: below 1, a knock grows heavier. `regionMs` stays in the source's own time.
 */
export type SoundLayer = { source: SoundSource; regionMs?: readonly [number, number]; rate?: number; offsetMs?: number; gain?: readonly [number, number] };
/**
 * What a clip of a looping cue repeats: about the span [start, end) of its mixed layers, moved to the nearest zero
 * crossings. The `crossfadeMs` after the end are blended over the start, so the layers must be that much longer.
 */
export type SoundLoop = { regionMs: readonly [number, number]; crossfadeMs: number };
/** `loop` is set exactly on the clips of a looping cue. */
export type SoundClip = { id: string; layers: readonly SoundLayer[]; loop?: SoundLoop };
export type SoundBus = "effects" | "ui" | "ambience" | "music";
export type SoundCue = {
  /** Cue kind as game-audio's `CueSpec.kind`; the consumer maps its events onto these. */
  kind: string;
  /** What the cue stands for in the consumer, and what it sounds like. */
  event: string; sound: string;
  bus: SoundBus; spatial: boolean; priority: number; maxVoices: number; cooldownMs: number; pitchJitter: number;
  /** Playback gain relative to the normalised clip; 0 when absent. */
  gainDb?: number;
  /** How game-audio picks among the clips; its default (round robin) when absent. */
  variants?: "round_robin" | "random";
  /** Target duration range; clips are cut (with a fade) at the maximum. */
  durationMs: readonly [number, number];
  /** Fades that differ from the bundle's rules: a long decay, or edges that cross over when the cue is retriggered. */
  fades?: Partial<Pick<SoundRules, "fadeInMs" | "fadeOutMs" | "cutFadeOutMs">>;
  /** The cue repeats until the game stops it, then fades out over `fadeMs`. Its clips aren't trimmed or faded. */
  loop?: { fadeMs: number };
  clips: readonly SoundClip[];
};
export type SoundBundleRecipe = {
  /** The rolling release name. The tar, the descriptor and the bundle keys are named after it. */
  release: string;
  /** The recipe's own path, recorded with its hash in the lineage. */
  recipeSource: string;
  /** Where `recipeSource` is found, when not in this repository. */
  recipeRoot?: string;
  descriptorSchema: string;
  rules: SoundRules;
  /** The manifest's distance fade for spatial cues, in the consumer's metres; game-audio's default when absent. */
  attenuation?: { minDistance: number; maxDistance: number };
  /** The archives and single files the clips come from, in the descriptor's order. */
  origins: readonly string[];
  /** Origins that are not in the catalog, by id: the build fetches them. */
  recordings?: Readonly<Record<string, SoundRecording>>;
  cues: readonly SoundCue[];
};
/**
 * A CC0 recording that stays where it was published. The build fetches it once and checks it, so nothing of it is
 * stored in a repository. A zip archive is named like one in the catalog, its members by `archiveMember`. `page` is
 * where the licence can be read.
 */
export type SoundRecording = { title: string; author: string; url: string; page: string; sha256: string; licenseNote?: string };

export const kebab = (value: string) => value.replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/[_\s]+/g, "-").toLowerCase();
/** The catalog source of an archive member: `<archive>.<file name in kebab case>-<extension>`. */
export function archiveMember(archive: string, path: string): SoundSource {
  const base = path.split("/").pop()!, dot = base.lastIndexOf(".");
  return { id: `${archive}.${kebab(base.slice(0, dot))}-${base.slice(dot + 1).toLowerCase()}`, archive, path };
}
export const kenneyImpact = (name: string) => archiveMember("kenney.impact-sounds", `Audio/${name}.ogg`);
export const kenneyInterface = (name: string) => archiveMember("kenney.interface-sounds", `Audio/${name}.ogg`);
export const kenneyRpg = (name: string) => archiveMember("kenney.rpg-audio", `Audio/${name}.ogg`);
export const kenneySciFi = (name: string) => archiveMember("kenney.sci-fi-sounds", `Audio/${name}.ogg`);
export const kenneyJingle = (folder: string, name: string) => archiveMember("kenney.music-jingles", `Audio/${folder}/${name}.ogg`);

/** A clip that is one whole source. */
export const oneShot = (id: string, source: SoundSource): SoundClip => ({ id, layers: [{ source }] });

/** The purpose tag of a cue kind; every catalog source of the cue carries it. */
export const cueTag = (kind: string) => `sfx.${kebab(kind)}`;

/** Every source the recipe's clips use, once each, in order of first use. */
export function recipeSources(recipe: SoundBundleRecipe): SoundSource[] {
  const layers = recipe.cues.flatMap((cue) => cue.clips.flatMap((clip) => clip.layers));
  return [...new Map(layers.map(({ source }) => [source.id, source])).values()];
}

/** The sample rate to decode a source at so that, played at `sampleRate`, it runs `rate` times as fast. */
export function decodeRate(rate: number, sampleRate: number): number {
  const decoded = Math.round(sampleRate / rate);
  if (!(rate > 0) || decoded < 8_000 || decoded > 192_000) throw new Error(`a layer can't run at rate ${rate}`);
  return decoded;
}

export const msToFrames = (ms: number, sampleRate: number) => Math.round((ms * sampleRate) / 1000);

export function peakOf(samples: Int16Array): number {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  return peak;
}

/**
 * The trim window of a mono clip: from `prerollMs` before the onset to `tailPadMs` after the last sample above the
 * tail threshold, cut at `maxMs`. `cut` says whether the cue maximum ended the clip before its natural tail.
 */
export function trimWindow(samples: Int16Array, maxMs: number, rules: SoundRules) {
  const peak = peakOf(samples);
  if (peak === 0) throw new Error("clip is silent");
  const onsetLevel = Math.max(1, Math.ceil(peak / rules.onsetDivisor)), tailLevel = Math.max(1, Math.ceil(peak / rules.tailDivisor));
  let onset = 0;
  while (Math.abs(samples[onset]!) < onsetLevel) onset += 1;
  let last = samples.length - 1;
  while (Math.abs(samples[last]!) < tailLevel) last -= 1;
  const startFrame = Math.max(0, onset - msToFrames(rules.prerollMs, rules.sampleRate));
  const naturalEnd = Math.min(samples.length, last + 1 + msToFrames(rules.tailPadMs, rules.sampleRate));
  const maxEnd = startFrame + msToFrames(maxMs, rules.sampleRate);
  const cut = naturalEnd > maxEnd;
  return { startFrame, endFrame: cut ? maxEnd : naturalEnd, onsetFrame: onset, cut };
}

/** Fade lengths for a trimmed clip of `frames` frames. */
export function fadeFrames(frames: number, cut: boolean, rules: SoundRules) {
  const fadeOutFrames = Math.min(Math.floor(frames / 2), msToFrames(cut ? rules.cutFadeOutMs : rules.fadeOutMs, rules.sampleRate));
  return { fadeInFrames: Math.min(msToFrames(rules.fadeInMs, rules.sampleRate), frames - fadeOutFrames), fadeOutFrames };
}

/**
 * The frame nearest to `frame` where the signal rises through zero, so nothing is cut in the middle of a swing. A
 * silent first frame counts, so music that starts on the beat keeps its timing.
 */
export function zeroCrossing(samples: Int16Array, frame: number): number {
  const rises = (at: number) => at === 0 ? samples[0] === 0 : at > 0 && at < samples.length && samples[at - 1]! < 0 && samples[at]! >= 0;
  for (let distance = 0; distance < samples.length; distance += 1) {
    if (rises(frame - distance)) return frame - distance;
    if (rises(frame + distance)) return frame + distance;
  }
  throw new Error("clip never crosses zero");
}

export type SoundLoopWindow = { startFrame: number; endFrame: number; crossfade: { frames: number; fadeFrames: number } };

/**
 * The frames of a seamless loop. The clip is [startFrame, endFrame) with its first `crossfade.frames` blended from
 * the audio that follows endFrame, so playback runs on from the last frame into the first as the source does.
 * Two stretches of a recording are unrelated, and plain linear fades would dip by 3 dB halfway. For those the fades
 * take 3/4 of the crossfade each and overlap in its middle half, which holds the level within 0.6 dB. Music is cut a
 * whole number of bars apart, where both stretches can match and overlapping fades would swell, so its fades are plain.
 */
export function loopWindow(samples: Int16Array, loop: SoundLoop, bus: SoundBus, rules: SoundRules): SoundLoopWindow {
  const startFrame = zeroCrossing(samples, msToFrames(loop.regionMs[0], rules.sampleRate));
  const endFrame = zeroCrossing(samples, msToFrames(loop.regionMs[1], rules.sampleRate));
  const frames = msToFrames(loop.crossfadeMs, rules.sampleRate);
  if (frames < 1 || endFrame - startFrame < 2 * frames) throw new Error("a loop must be at least twice as long as its crossfade");
  if (endFrame + frames > samples.length) throw new Error("a loop needs its crossfade's length of audio after its end");
  return { startFrame, endFrame, crossfade: { frames, fadeFrames: bus === "music" ? frames : Math.round((frames * 3) / 4) } };
}

/** The rational audio.gain@1 parameters that bring `peak` to the rules' peak target. */
export function normaliseGain(peak: number, rules: SoundRules) {
  const numerator = Math.round((rules.peakTarget * GAIN_DENOMINATOR) / peak);
  if (numerator > 160_000) throw new Error(`clip peak ${peak} is too quiet to normalise within audio.gain@1's range`);
  return { numerator, denominator: GAIN_DENOMINATOR };
}

const round2 = (value: number) => Math.round(value * 100) / 100;
/** Peak and RMS level in dBFS (full scale 32768), rounded to 0.01 dB. RMS is unweighted, not LUFS. */
export function loudness(samples: Int16Array) {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  const rms = Math.sqrt(sum / samples.length);
  return { peakDbfs: round2(20 * Math.log10(peakOf(samples) / 32768)), rmsDbfs: round2(20 * Math.log10(rms / 32768)) };
}
