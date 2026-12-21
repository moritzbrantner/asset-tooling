// The feedback kits preview (#144): the shared rules it plays by, checked on hand-made variants and on the real release
// descriptor, and the page build writing the descriptor and every file the client fetches.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { admitEvent, audioAt, cueSchedule, parsePreviewDescriptor, visualAt, type PreviewFrame, type PreviewKit, type PreviewVariant } from "../src/feedback-kit-preview.ts";
import { renderFeedbackKitsHtml, writeFeedbackKitsPage } from "../src/feedback-kits-page.ts";

const repositoryRoot = path.resolve(import.meta.dirname, "..");
const frame = (index: number, timeMs: number, durationMs: number, empty = false): PreviewFrame => ({
  id: `f${index}`, index, timeMs, durationMs, empty, rect: { x: 0, y: 0, width: 1, height: 1 }, trimOffset: { x: 0, y: 0 }, sourceSize: { width: 8, height: 8 },
});
const variant = (endMs: number): PreviewVariant => ({
  visual: { onsetMs: 10, durationMs: 100, loop: false, frames: [frame(0, 0, 20, true), frame(1, 20, 50), frame(2, 70, 30)], png: { width: 8, height: 8 } },
  reducedMotion: { frameId: "f1", frameIndex: 1, png: { width: 8, height: 8 } },
  audio: { onsetMs: 30, durationMs: 60, frameCount: 2880, peakDbfs: -6, rmsDbfs: -18 }, endMs,
});
const kit = (overflow: "drop-new" | "replace-oldest", maxActive = 2): PreviewKit => ({
  kit: "test.kit", consumer: "test", recipeSha256: "0".repeat(64), concurrency: { maxActive, overflow }, variants: { strong: variant(110), subtle: variant(110) },
});
const on = { visual: true, reducedMotion: false, audio: true };

test("frames step by their authored times from the visual onset and end blank", () => {
  const v = variant(110);
  assert.equal(visualAt(v, 9, on).kind, "none");
  assert.equal(visualAt(v, 10, on).kind, "none", "the authored first frame is empty");
  for (const [t, id] of [[30, "f1"], [79, "f1"], [80, "f2"], [109, "f2"]] as const) {
    const shown = visualAt(v, t, on);
    assert.equal(shown.kind === "frame" && shown.frame.id, id, `${t} ms`);
  }
  assert.equal(visualAt(v, 110, on).kind, "none");
});

test("reduced motion holds the still for the visual's span, and visual off draws nothing", () => {
  const v = variant(110);
  assert.equal(visualAt(v, 10, { visual: true, reducedMotion: true }).kind, "still");
  assert.equal(visualAt(v, 109, { visual: true, reducedMotion: true }).kind, "still");
  assert.equal(visualAt(v, 110, { visual: true, reducedMotion: true }).kind, "none");
  assert.equal(visualAt(v, 50, { visual: false, reducedMotion: true }).kind, "none");
});

test("the cue plays from its onset for its duration, never when muted, and resumes at an exact offset", () => {
  const v = variant(110);
  assert.equal(audioAt(v, 29, on), null);
  assert.deepEqual(audioAt(v, 30, on), { offsetMs: 0 });
  assert.deepEqual(audioAt(v, 89, on), { offsetMs: 59 });
  assert.equal(audioAt(v, 90, on), null);
  assert.equal(audioAt(v, 50, { audio: false }), null);
  assert.deepEqual(cueSchedule(v, 5, on), { delayMs: 25, offsetMs: 0 });
  assert.deepEqual(cueSchedule(v, 45, on), { delayMs: 0, offsetMs: 15 });
  assert.equal(cueSchedule(v, 95, on), null);
  assert.equal(cueSchedule(v, 5, { audio: false }), null);
});

test("concurrency: drop-new rejects at the limit, replace-oldest retires the oldest, finished events free a slot", () => {
  const e = (id: number, atMs: number) => ({ id, atMs, intensity: "strong" as const });
  const dropped = admitEvent(kit("drop-new"), [e(1, 0), e(2, 5)], e(3, 10));
  assert.equal(dropped.admitted, false);
  assert.deepEqual(dropped.active.map((x) => x.id), [1, 2]);
  const replaced = admitEvent(kit("replace-oldest"), [e(2, 5), e(1, 0)], e(3, 10));
  assert.equal(replaced.admitted, true);
  assert.deepEqual(replaced.replaced.map((x) => x.id), [1]);
  assert.deepEqual(replaced.active.map((x) => x.id), [2, 3]);
  const freed = admitEvent(kit("drop-new"), [e(1, 0), e(2, 5)], e(3, 110));
  assert.equal(freed.admitted, true);
  assert.deepEqual(freed.expired.map((x) => x.id), [1]);
  assert.deepEqual(freed.active.map((x) => x.id), [2, 3]);
  // A burst of 8 under a limit of 2 shows at most 2 at once whatever the policy.
  for (const overflow of ["drop-new", "replace-oldest"] as const) {
    let active: ReturnType<typeof admitEvent>["active"] = [];
    for (let id = 1; id <= 8; id += 1) active = admitEvent(kit(overflow), active, e(id, 0)).active;
    assert.equal(active.length, 2, overflow);
  }
});

test("the descriptor parser rejects other schemas and time origins", () => {
  assert.throws(() => parsePreviewDescriptor({ schema: "other" }), /not a feedback-kits-descriptor-v1/);
  assert.throws(() => parsePreviewDescriptor({ schema: "feedback-kits-descriptor-v1", time: { unit: "s", origin: "accepted-cosmetic-event" }, kits: [] }), /time origin/);
  assert.throws(() => parsePreviewDescriptor({ schema: "feedback-kits-descriptor-v1", time: { unit: "ms", origin: "accepted-cosmetic-event" }, kits: [] }), /no kits/);
});

test("the shell carries every control the client binds", () => {
  const html = renderFeedbackKitsHtml();
  for (const id of ["view", "accepted", "time", "time-value", "kits", "consumer", "trigger", "restart", "stop", "play", "burst",
    "intensity-strong", "intensity-subtle", "visual", "reduced-motion", "audio", "zoom-2", "zoom-4", "zoom-8", "facts"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /id="audio" aria-pressed="false"/, "sound starts off");
});

test("the page build writes the release descriptor and every atlas, still and cue the client fetches", { timeout: 120_000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "feedback-kits-page-"));
  try {
    const outDir = path.join(dir, "page");
    const result = await writeFeedbackKitsPage({ repositoryRoot, outDir });
    const descriptor = parsePreviewDescriptor(JSON.parse(await readFile(path.join(outDir, "kits", "feedback-kits.descriptor.json"), "utf8")));
    assert.equal(result.kits, descriptor.kits.length);
    await access(path.join(outDir, "index.html"));
    await access(path.join(outDir, "app.js"));
    for (const k of descriptor.kits) for (const intensity of ["strong", "subtle"] as const) {
      for (const suffix of ["atlas.png", "still.png", "wav"]) await access(path.join(outDir, "kits", `${k.kit}-${intensity}.${suffix}`));
      // On the real kits, the last authored frame is blank and the still is a visible frame.
      const v = k.variants[intensity];
      assert.equal(visualAt(v, v.visual.onsetMs + v.visual.durationMs - 1, on).kind, "none", `${k.kit} ${intensity} ends blank`);
      assert.equal(visualAt(v, v.visual.onsetMs, { visual: true, reducedMotion: true }).kind, "still");
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
