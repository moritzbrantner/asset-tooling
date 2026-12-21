// What the feedback kits preview page (#144, workbench/feedback-kits/) shows at an exact time, read from the release's
// feedback-kits-descriptor-v1 by the rules in docs/feedback-kits.md#consumer-use. The page and its tests share these
// functions, so the preview follows the same semantics as a consumer: frames step by their `timeMs` from `visual.onsetMs`,
// the still stands in for the motion under reduced motion, the cue starts at `audio.onsetMs`, and repeated events obey
// the kit's declared `concurrency`. Nothing here decides whether an event happened; the page triggers it.

export type PreviewFrame = {
  id: string; index: number; timeMs: number; durationMs: number; empty: boolean;
  rect: { x: number; y: number; width: number; height: number };
  trimOffset: { x: number; y: number }; sourceSize: { width: number; height: number };
};
export type PreviewVariant = {
  visual: { onsetMs: number; durationMs: number; loop: false; frames: PreviewFrame[]; png: { width: number; height: number } };
  reducedMotion: { frameId: string; frameIndex: number; png: { width: number; height: number } };
  audio: { onsetMs: number; durationMs: number; frameCount: number; peakDbfs: number; rmsDbfs: number };
  endMs: number;
};
export type PreviewKit = {
  kit: string; consumer: string; recipeSha256: string;
  concurrency: { maxActive: number; overflow: "drop-new" | "replace-oldest" };
  variants: { strong: PreviewVariant; subtle: PreviewVariant };
};
export type PreviewDescriptor = { schema: "feedback-kits-descriptor-v1"; time: { unit: "ms"; origin: "accepted-cosmetic-event" }; kits: PreviewKit[] };
export type PreviewIntensity = "strong" | "subtle";
export type PreviewOptions = { visual: boolean; reducedMotion: boolean; audio: boolean };

export type VisualState = { kind: "none" } | { kind: "still" } | { kind: "frame"; frame: PreviewFrame };
/** The cue's playback position at a time, or null when it is silent then (muted, not started yet, or finished). */
export type AudioState = { offsetMs: number } | null;

/** The visual at `t` ms after the event: an authored frame, the reduced-motion still, or nothing. */
export function visualAt(variant: PreviewVariant, t: number, options: Pick<PreviewOptions, "visual" | "reducedMotion">): VisualState {
  const local = t - variant.visual.onsetMs;
  if (!options.visual || local < 0 || local >= variant.visual.durationMs) return { kind: "none" };
  if (options.reducedMotion) return { kind: "still" };
  const frame = variant.visual.frames.find((f) => local >= f.timeMs && local < f.timeMs + f.durationMs);
  return frame && !frame.empty ? { kind: "frame", frame } : { kind: "none" };
}

/** The cue's position at `t` ms after the event. */
export function audioAt(variant: PreviewVariant, t: number, options: Pick<PreviewOptions, "audio">): AudioState {
  const offsetMs = t - variant.audio.onsetMs;
  return options.audio && offsetMs >= 0 && offsetMs < variant.audio.durationMs ? { offsetMs } : null;
}

/** When to start the cue for playback resumed at `t` ms after the event: a delay before it, or an offset into it. */
export function cueSchedule(variant: PreviewVariant, t: number, options: Pick<PreviewOptions, "audio">): { delayMs: number; offsetMs: number } | null {
  if (!options.audio) return null;
  if (t < variant.audio.onsetMs) return { delayMs: variant.audio.onsetMs - t, offsetMs: 0 };
  const playing = audioAt(variant, t, options);
  return playing ? { delayMs: 0, offsetMs: playing.offsetMs } : null;
}

export type PreviewEvent ={ id: number; atMs: number; intensity: PreviewIntensity };
export type Admission = { admitted: boolean; active: PreviewEvent[]; replaced: PreviewEvent[]; expired: PreviewEvent[] };

/**
 * Admits a new event at `event.atMs` under the kit's concurrency. Events whose presentation has ended (`endMs`) are
 * retired first; then, at `maxActive`, `drop-new` rejects the new event and `replace-oldest` retires the oldest one.
 */
export function admitEvent(kit: PreviewKit, active: readonly PreviewEvent[], event: PreviewEvent): Admission {
  const live: PreviewEvent[] = [], expired: PreviewEvent[] = [];
  for (const e of active) (event.atMs - e.atMs < kit.variants[e.intensity].endMs ? live : expired).push(e);
  live.sort((a, b) => a.atMs - b.atMs || a.id - b.id);
  if (live.length < kit.concurrency.maxActive) return { admitted: true, active: [...live, event], replaced: [], expired };
  if (kit.concurrency.overflow === "drop-new") return { admitted: false, active: live, replaced: [], expired };
  const replaced = live.splice(0, live.length - kit.concurrency.maxActive + 1);
  return { admitted: true, active: [...live, event], replaced, expired };
}

/** Accepts only a feedback-kits-descriptor-v1 with at least one kit, so the page fails visibly on anything else. */
export function parsePreviewDescriptor(value: unknown): PreviewDescriptor {
  const d = value as Partial<PreviewDescriptor> | null;
  if (!d || d.schema !== "feedback-kits-descriptor-v1") throw new Error("not a feedback-kits-descriptor-v1");
  if (d.time?.unit !== "ms" || d.time.origin !== "accepted-cosmetic-event") throw new Error("unsupported feedback kit time origin");
  if (!Array.isArray(d.kits) || d.kits.length === 0) throw new Error("the descriptor has no kits");
  return d as PreviewDescriptor;
}
