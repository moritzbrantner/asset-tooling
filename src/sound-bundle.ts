// The shared sound bundle recipe (docs/sound-bundles.md): a bundle is data. It names every cue, its clip variants
// and, per clip, the catalog source(s) it is made from, plus the trim, fade and peak rules they all follow. The
// builder (src/sound-bundle-build.ts) turns a recipe into a packed release; src/combat-sounds.ts,
// src/shooter-sounds.ts and src/zoo-sounds.ts are recipes. The frame arithmetic for trimming and gain lives here, as pure integer functions, so
// tests can check it without FFmpeg or hydrated sources.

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
 * placed at `offsetMs` and scaled by gain[0] / gain[1] before mixing.
 */
export type SoundLayer = { source: SoundSource; regionMs?: readonly [number, number]; offsetMs?: number; gain?: readonly [number, number] };
export type SoundClip = { id: string; layers: readonly SoundLayer[] };
export type SoundBus = "effects" | "ui";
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
  clips: readonly SoundClip[];
};
export type SoundBundleRecipe = {
  /** The rolling release name. The tar, the descriptor and the bundle keys are named after it. */
  release: string;
  /** The recipe's own path, recorded with its hash in the lineage. */
  recipeSource: string;
  descriptorSchema: string;
  rules: SoundRules;
  /** The manifest's distance fade for spatial cues, in the consumer's metres; game-audio's default when absent. */
  attenuation?: { minDistance: number; maxDistance: number };
  /** The archives and single files the clips come from, in the descriptor's order. */
  origins: readonly string[];
  cues: readonly SoundCue[];
};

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
