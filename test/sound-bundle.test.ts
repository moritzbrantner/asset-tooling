// The pure trim, fade and gain arithmetic every sound bundle is built with (src/sound-bundle.ts), and the recipe check.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { decodePcmWav } from "../src/audio.js";
import { executeAudioSynthesizeOperation } from "../src/audio-operations.js";
import { resolveAssetObject } from "../src/asset-store.js";
import type { AssetRef } from "../src/operations.js";
import { bakeLoop, buildSoundBundle } from "../src/sound-bundle-build.ts";
import { archiveMember, decodeRate, fadeFrames, loopWindow, msToFrames, normaliseGain, SOUND_RULES as rules, trimWindow, zeroCrossing, type SoundBundleRecipe } from "../src/sound-bundle.ts";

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

test("a layer's rate is the ratio of the bundle's sample rate to the one it is decoded at", () => {
  assert.equal(decodeRate(1, 44_100), 44_100);
  assert.equal(decodeRate(0.5, 44_100), 88_200); // twice the frames: half as fast, an octave down
  assert.equal(decodeRate(2, 44_100), 22_050);
  for (const rate of [0, 0.1, 10]) assert.throws(() => decodeRate(rate, 44_100), /can't run at rate/);
});

test("a loop runs on from its last frame into its first as the source does, and holds its level", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "sound-loop-"));
  try {
    const source = (await executeAudioSynthesizeOperation(root, {
      parameters: { waveform: "noise", sampleRate: rules.sampleRate, channels: 1, frameCount: frames(6000), amplitude: 8000, seed: "7" }, inputs: {},
    })).outputs.output as AssetRef;
    const samples = async (ref: AssetRef) => decodePcmWav(await resolveAssetObject(root, ref)).samples;
    const noise = await samples(source);
    const window = loopWindow(noise, { regionMs: [500, 4500], crossfadeMs: 1000 }, "ambience", rules);
    const { startFrame, endFrame, crossfade } = window;
    for (const frame of [startFrame, endFrame]) assert.ok(noise[frame - 1]! < 0 && noise[frame]! >= 0, "cut at a rising zero crossing");
    const { pcm, processing } = await bakeLoop(root, source, window);
    assert.deepEqual(processing, { trim: { startFrame, endFrame }, crossfade });
    const loop = await samples(pcm);
    assert.equal(loop.length, endFrame - startFrame);
    assert.equal(loop[loop.length - 1], noise[endFrame - 1]);
    // The first quarter of the crossfade keeps the audio after the end at full level, under the start fading in.
    assert.equal(loop[0], noise[endFrame]);
    assert.deepEqual(loop.slice(crossfade.frames), noise.slice(startFrame + crossfade.frames, endFrame));
    const rms = (part: Int16Array) => Math.sqrt(part.reduce((sum, sample) => sum + sample * sample, 0) / part.length);
    for (let from = 0; from < crossfade.frames; from += frames(100)) {
      assert.ok(Math.abs(20 * Math.log10(rms(loop.slice(from, from + frames(100))) / rms(noise))) < 0.75, `level ${from} frames into the crossfade`);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("music crossfades linearly, a silent start counts as a zero crossing, and a loop needs audio after its end", () => {
  const samples = Int16Array.from({ length: frames(1000) }, (_, index) => Math.round(8000 * Math.sin((2 * Math.PI * index) / 100)));
  assert.equal(zeroCrossing(samples, 40), 0);
  assert.equal(zeroCrossing(samples, 160), 200);
  assert.deepEqual(loopWindow(samples, { regionMs: [0, 900], crossfadeMs: 10 }, "music", rules), { startFrame: 0, endFrame: 39_700, crossfade: { frames: 441, fadeFrames: 441 } });
  assert.throws(() => loopWindow(samples, { regionMs: [0, 990], crossfadeMs: 100 }, "ambience", rules), /after its end/);
  assert.throws(() => loopWindow(samples, { regionMs: [0, 100], crossfadeMs: 90 }, "ambience", rules), /twice as long/);
});

test("a recipe whose origins don't match its clips' sources fails before anything is decoded", async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), "sound-bundle-"));
  try {
    const source = archiveMember("kenney.sci-fi-sounds", "Audio/laserSmall_000.ogg");
    const cues: SoundBundleRecipe["cues"] = [{
      kind: "weapon.laser", event: "a laser fired", sound: "short laser zap", bus: "effects", spatial: true, priority: 1, maxVoices: 4, cooldownMs: 0, pitchJitter: 0,
      durationMs: [80, 180], clips: [{ id: "weapon.laser.1", layers: [{ source, gain: [1, 1] }] }],
    }];
    await assert.rejects(buildSoundBundle({ release: "test-sounds", recipeSource: "test/sound-bundle.test.ts", descriptorSchema: "sound-bundle-descriptor-v1", rules, origins: [], cues }, { outDir: out }), /origins must list exactly/);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
