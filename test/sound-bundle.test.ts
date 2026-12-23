// The pure trim, fade and gain arithmetic every sound bundle is built with (src/sound-bundle.ts), and the recipe check.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { COMBAT_SOUNDS } from "../src/combat-sounds.ts";
import { buildSoundBundle } from "../src/sound-bundle-build.ts";
import { fadeFrames, msToFrames, normaliseGain, SOUND_RULES as rules, trimWindow } from "../src/sound-bundle.ts";

const frames = (ms: number) => msToFrames(ms, rules.sampleRate);

test("trim keeps under 5 ms before the transient, cuts at the cue maximum and normalises to about −3 dBFS", () => {
  const samples = new Int16Array(frames(600));
  const onset = frames(100);
  samples[frames(40)] = 200; // low noise well under peak / 32 before the transient
  for (let i = onset; i < samples.length; i += 1) samples[i] = Math.round(8000 * Math.exp(-(i - onset) / 6000)) * (i % 2 ? 1 : -1);
  const window = trimWindow(samples, 300, rules);
  assert.equal(window.onsetFrame, onset);
  assert.ok(onset - window.startFrame <= frames(5) && onset - window.startFrame > 0);
  assert.equal(window.endFrame - window.startFrame, frames(300));
  assert.equal(window.cut, true);
  const short = trimWindow(samples, 2000, rules);
  assert.equal(short.cut, false);
  assert.ok(short.endFrame <= samples.length);
  assert.ok(Math.abs(samples[short.endFrame - 1 - frames(10)]!) >= Math.ceil(8000 / 256) || short.endFrame === samples.length);
  assert.deepEqual(fadeFrames(1000, true, rules), { fadeInFrames: 44, fadeOutFrames: 500 });
  assert.deepEqual(fadeFrames(44_100, false, rules), { fadeInFrames: 44, fadeOutFrames: 221 });
  const gain = normaliseGain(8000, rules);
  assert.equal(gain.denominator, 10_000);
  assert.ok(Math.abs(Math.round((8000 * gain.numerator) / gain.denominator) - rules.peakTarget) <= 1);
  assert.throws(() => normaliseGain(10, rules), /too quiet/);
  assert.throws(() => trimWindow(new Int16Array(10), 100, rules), /silent/);
});

test("a bundle's own rules change its fades and peak", () => {
  const soft = { ...rules, fadeInMs: 2, cutFadeOutMs: 80, peakTarget: 16_384 };
  assert.deepEqual(fadeFrames(44_100, true, soft), { fadeInFrames: 88, fadeOutFrames: 3528 });
  assert.equal(normaliseGain(8192, soft).numerator, 20_000);
});

test("a recipe whose origins don't match its clips' sources fails before anything is decoded", async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), "sound-bundle-"));
  try {
    await assert.rejects(buildSoundBundle({ ...COMBAT_SOUNDS, origins: COMBAT_SOUNDS.origins.slice(1) }, { outDir: out }), /origins must list exactly/);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
