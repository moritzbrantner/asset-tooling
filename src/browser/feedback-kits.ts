// Client of the feedback kits preview (#144), built into dist/pages/workbench/feedback-kits/app.js. It reads the
// release descriptor and plays each kit by the shared rules in src/feedback-kit-preview.ts. The page itself stands in for
// the runtime owner: it accepts every trigger, places the effect, and plays sound only after the visitor turns it on.
import {
  admitEvent, cueSchedule, parsePreviewDescriptor, visualAt,
  type PreviewEvent, type PreviewIntensity, type PreviewKit, type PreviewOptions, type PreviewVariant,
} from "../feedback-kit-preview.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("view"), context = canvas.getContext("2d")!;
const accepted = $("accepted"), time = $<HTMLInputElement>("time"), timeValue = $("time-value");
const BURST = 8;

const descriptor = parsePreviewDescriptor(await fetch("kits/feedback-kits.descriptor.json").then((r) => {
  if (!r.ok) throw new Error(`descriptor: HTTP ${r.status}`);
  return r.json();
}).catch((error) => { accepted.textContent = `Could not load the kits: ${error.message}`; throw error; }));

const loadImage = (url: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error(`image ${url}`));
  image.src = url;
});
const file = (kit: PreviewKit, intensity: PreviewIntensity, suffix: string) => `kits/${kit.kit}-${intensity}.${suffix}`;
const images = new Map<string, { atlas: HTMLImageElement; still: HTMLImageElement }>();
await Promise.all(descriptor.kits.flatMap((kit) => (["strong", "subtle"] as const).map(async (intensity) => {
  const [atlas, still] = await Promise.all([loadImage(file(kit, intensity, "atlas.png")), loadImage(file(kit, intensity, "still.png"))]);
  images.set(`${kit.kit}/${intensity}`, { atlas, still });
}))).catch((error) => { accepted.textContent = `Could not load the kits: ${error.message}`; throw error; });

const state = {
  kit: descriptor.kits[0]!, intensity: "strong" as PreviewIntensity, zoom: 4,
  options: { visual: true, reducedMotion: false, audio: false } as PreviewOptions,
  now: 0, playing: false, lastTick: 0, nextId: 1,
  events: [] as PreviewEvent[], focus: null as PreviewEvent | null, placement: new Map<number, number>(),
  counts: { accepted: 0, shown: 0, dropped: 0, replaced: 0 },
};
const variantOf = (event: PreviewEvent): PreviewVariant => state.kit.variants[event.intensity];

// Audio: no AudioContext exists until the visitor turns sound on, so nothing can play before that gesture.
let audio: AudioContext | null = null;
const cues = new Map<string, AudioBuffer>(), voices = new Map<number, AudioBufferSourceNode>();
async function enableAudio() {
  audio ??= new AudioContext();
  await audio.resume();
  await Promise.all(descriptor.kits.flatMap((kit) => (["strong", "subtle"] as const).map(async (intensity) => {
    const key = `${kit.kit}/${intensity}`;
    if (cues.has(key)) return;
    const bytes = await fetch(file(kit, intensity, "wav")).then((r) => r.arrayBuffer());
    cues.set(key, await audio!.decodeAudioData(bytes));
  })));
}
function silence(id?: number) {
  for (const [voice, source] of voices) if (id === undefined || voice === id) { try { source.stop(); } catch { /* already ended */ } voices.delete(voice); }
}
function schedule(event: PreviewEvent) {
  silence(event.id);
  const cue = cues.get(`${state.kit.kit}/${event.intensity}`);
  const when = cueSchedule(variantOf(event), state.now - event.atMs, state.options);
  if (!audio || !cue || !when || !state.playing) return;
  const source = audio.createBufferSource();
  source.buffer = cue;
  source.connect(audio.destination);
  source.onended = () => { if (voices.get(event.id) === source) voices.delete(event.id); };
  source.start(audio.currentTime + when.delayMs / 1000, when.offsetMs / 1000);
  voices.set(event.id, source);
}

function trigger(placement = 0) {
  const event: PreviewEvent = { id: state.nextId++, atMs: state.now, intensity: state.intensity };
  state.counts.accepted += 1;
  const admission = admitEvent(state.kit, state.events, event);
  for (const retired of [...admission.replaced, ...admission.expired]) { silence(retired.id); state.placement.delete(retired.id); }
  state.counts.replaced += admission.replaced.length;
  state.events = admission.active;
  if (!admission.admitted) { state.counts.dropped += 1; return; }
  state.counts.shown += 1;
  state.placement.set(event.id, placement);
  state.focus = event;
  if (!state.playing) play();
  schedule(event);
}
function play() {
  state.playing = true;
  state.lastTick = performance.now();
  for (const event of state.events) schedule(event);
}
function stop() { state.playing = false; silence(); }
function reset() {
  stop();
  state.events = []; state.focus = null; state.placement.clear(); state.now = 0;
  state.counts = { accepted: 0, shown: 0, dropped: 0, replaced: 0 };
}

function draw() {
  const dpr = window.devicePixelRatio || 1, width = Math.round(canvas.clientWidth * dpr), height = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  context.imageSmoothingEnabled = false;
  context.fillStyle = "#1d1f24";
  context.fillRect(0, 0, width, height);
  const scale = state.zoom * dpr;
  for (const event of state.events) {
    const variant = variantOf(event), set = images.get(`${state.kit.kit}/${event.intensity}`)!;
    const shown = visualAt(variant, state.now - event.atMs, state.options);
    if (shown.kind === "none") continue;
    const first = variant.visual.frames[0]!, source = first.sourceSize;
    const left = width / 2 + (state.placement.get(event.id) ?? 0) * 0.6 * source.width * scale - (source.width * scale) / 2, top = height / 2 - (source.height * scale) / 2;
    if (shown.kind === "still") context.drawImage(set.still, left, top, source.width * scale, source.height * scale);
    else {
      const { rect, trimOffset } = shown.frame;
      context.drawImage(set.atlas, rect.x, rect.y, rect.width, rect.height, left + trimOffset.x * scale, top + trimOffset.y * scale, rect.width * scale, rect.height * scale);
    }
  }
}

function render() {
  const focus = state.focus, end = focus ? variantOf(focus).endMs : state.kit.variants[state.intensity].endMs;
  const t = focus ? Math.min(Math.max(state.now - focus.atMs, 0), end) : 0;
  time.max = String(end);
  if (document.activeElement !== time || state.playing) time.value = String(Math.round(t));
  timeValue.textContent = `${Math.round(t)} ms`;
  const c = state.counts;
  accepted.textContent = c.accepted === 0 ? "Press Trigger to play this kit."
    : `Accepted events: ${c.accepted}. Shown: ${c.shown}, dropped: ${c.dropped}, replaced: ${c.replaced}. Active now: ${state.events.filter((e) => state.now - e.atMs < variantOf(e).endMs).length}.`;
  draw();
}
function tick(at: number) {
  if (state.playing) {
    state.now += at - state.lastTick;
    state.lastTick = at;
    const live = state.events.filter((e) => state.now - e.atMs < variantOf(e).endMs);
    if (live.length === 0) { state.playing = false; silence(); }
  }
  render();
  requestAnimationFrame(tick);
}

function facts() {
  const v = state.kit.variants[state.intensity];
  const rows: [string, string][] = [
    ["Kit", state.kit.kit], ["Made for", state.kit.consumer], ["Recipe", `${state.kit.recipeSha256.slice(0, 16)}…`],
    ["Visual", `${v.visual.durationMs} ms from ${v.visual.onsetMs} ms, ${v.visual.frames.length} frames`],
    ["Still", v.reducedMotion.frameId], ["Cue", `${v.audio.durationMs} ms from ${v.audio.onsetMs} ms`],
    ["Level", `peak ${v.audio.peakDbfs} dBFS, RMS ${v.audio.rmsDbfs} dBFS`], ["Ends", `${v.endMs} ms`],
    ["Concurrency", `${state.kit.concurrency.maxActive} at once, ${state.kit.concurrency.overflow}`],
  ];
  const list = $("facts");
  list.replaceChildren(...rows.flatMap(([term, value]) => {
    const dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = term; dd.textContent = value;
    return [dt, dd];
  }));
  $("consumer").textContent = state.kit.consumer;
}
function pressed(id: string, on: boolean) { $(id).setAttribute("aria-pressed", String(on)); }

const kitButtons = $("kits");
for (const kit of descriptor.kits) {
  const button = document.createElement("button");
  button.type = "button"; button.textContent = kit.kit; button.setAttribute("aria-pressed", String(kit === state.kit));
  button.addEventListener("click", () => {
    reset(); state.kit = kit;
    for (const other of kitButtons.children) other.setAttribute("aria-pressed", String(other === button));
    facts();
  });
  kitButtons.append(button);
}
for (const intensity of ["strong", "subtle"] as const) $(`intensity-${intensity}`).addEventListener("click", () => {
  reset(); state.intensity = intensity;
  pressed("intensity-strong", intensity === "strong"); pressed("intensity-subtle", intensity === "subtle");
  facts();
});
$("trigger").addEventListener("click", () => trigger());
$("restart").addEventListener("click", () => { reset(); trigger(); });
$("stop").addEventListener("click", stop);
$("play").addEventListener("click", () => {
  if (state.events.some((e) => state.now - e.atMs < variantOf(e).endMs)) play();
  else { reset(); trigger(); }
});
$("burst").addEventListener("click", () => { for (let i = 0; i < BURST; i += 1) trigger(i - (BURST - 1) / 2); });
$("visual").addEventListener("click", () => { state.options.visual = !state.options.visual; pressed("visual", state.options.visual); });
$("reduced-motion").addEventListener("click", () => { state.options.reducedMotion = !state.options.reducedMotion; pressed("reduced-motion", state.options.reducedMotion); });
$("audio").addEventListener("click", async () => {
  state.options.audio = !state.options.audio;
  pressed("audio", state.options.audio);
  if (!state.options.audio) { silence(); return; }
  await enableAudio();
  for (const event of state.events) schedule(event);
});
for (const zoom of [2, 4, 8]) $(`zoom-${zoom}`).addEventListener("click", () => {
  state.zoom = zoom;
  for (const other of [2, 4, 8]) pressed(`zoom-${other}`, other === zoom);
});
// Scrubbing stops playback and shows that exact time after the most recent event, silently.
time.addEventListener("input", () => {
  if (!state.focus) { reset(); trigger(); }
  stop();
  state.now = state.focus!.atMs + Number(time.value);
});
if (matchMedia("(prefers-reduced-motion: reduce)").matches) { state.options.reducedMotion = true; pressed("reduced-motion", true); }

facts();
requestAnimationFrame(tick);
