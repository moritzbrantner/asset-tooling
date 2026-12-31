// What every sound bundle must satisfy (docs/sound-bundles.md), for the per-bundle tests under test/hydrated: CC0,
// pinned, tagged and stored sources, and a deterministic build whose bundle, descriptor and SoundManifest agree.
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { verifyAssetBundleTar } from "../src/asset-bundle-pack.js";
import { readAssetBundleAsset, verifyAssetBundle, AUDIO_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { decodePcmWav } from "../src/audio.js";
import { buildSoundBundle, descriptorKey, SOUND_BUNDLE_VARIANT, soundManifestKey } from "../src/sound-bundle-build.ts";
import { cueTag, msToFrames, peakOf, recipeSources, type SoundBundleRecipe } from "../src/sound-bundle.ts";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const readJson = async (file: string) => JSON.parse(await readFile(path.join(root, file), "utf8"));
const sources: { sources: any[] } = await readJson("catalog/sources.json");
const storage: { entries: { sourceId: string; path: string }[] } = await readJson("catalog/storage.json");
const records = new Map(sources.sources.map((record) => [record.id, record]));

/** The JSON Schema subset the descriptor schemas use. */
function conforms(schema: any, value: any, rootSchema: any, at = "$"): string[] {
  if (schema.$ref) return conforms(rootSchema.$defs[schema.$ref.split("/").pop()], value, rootSchema, at);
  const errors: string[] = [];
  for (const part of schema.allOf ?? []) errors.push(...conforms(part, value, rootSchema, at));
  if ("const" in schema && JSON.stringify(value) !== JSON.stringify(schema.const)) return [...errors, `${at} is not ${schema.const}`];
  if (schema.enum && !schema.enum.includes(value)) return [...errors, `${at} is not one of ${schema.enum}`];
  const type = schema.type;
  if (type === "number" || type === "integer") { if (typeof value !== "number" || (type === "integer" && !Number.isInteger(value))) errors.push(`${at} is not a ${type}`); }
  else if (type === "boolean") { if (typeof value !== "boolean") errors.push(`${at} is not a boolean`); }
  else if (type === "string") { if (typeof value !== "string" || (schema.pattern && !new RegExp(schema.pattern).test(value))) errors.push(`${at} is not a matching string`); }
  else if (type === "array") {
    if (!Array.isArray(value)) return [...errors, `${at} is not an array`];
    if (schema.items) value.forEach((item, index) => errors.push(...conforms(schema.items, item, rootSchema, `${at}[${index}]`)));
  }
  if (type === "object" || schema.required || schema.properties) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [...errors, `${at} is not an object`];
    for (const key of schema.required ?? []) if (!(key in value)) errors.push(`${at}.${key} is missing`);
    for (const [key, item] of Object.entries(value)) {
      if (schema.properties?.[key]) errors.push(...conforms(schema.properties[key], item, rootSchema, `${at}.${key}`));
      else if (schema.additionalProperties === false) errors.push(`${at}.${key} is not allowed`);
    }
  }
  return errors;
}

/** Cue kinds and clip ids are unique, and every source is a CC0, pinned, tagged, LFS-stored catalog record or a pinned recording of the recipe. */
export function assertRecipeCatalog(recipe: SoundBundleRecipe) {
  const kinds = recipe.cues.map((cue) => cue.kind), clipIds = recipe.cues.flatMap((cue) => cue.clips.map((clip) => clip.id));
  assert.equal(new Set(kinds).size, kinds.length);
  assert.equal(new Set(clipIds).size, clipIds.length);
  const stored = new Set(storage.entries.map((entry) => entry.sourceId));
  for (const source of recipeSources(recipe)) {
    const recording = recipe.recordings?.[source.archive ?? source.id];
    if (recording) {
      assert.match(recording.sha256, /^[0-9a-f]{64}$/, `${source.id} is pinned`);
      assert.ok(recording.title && recording.author && recording.page.startsWith("https://") && recording.url.startsWith("https://"), `${source.id} says whose it is and where its licence stands`);
      continue;
    }
    const record = records.get(source.id);
    assert.ok(record, `${source.id} is registered`);
    assert.equal(record.license.spdx, "CC0-1.0");
    assert.ok(["kenney", "opengameart", "freesound"].includes(record.provider));
    assert.match(record.source.sha256, /^[0-9a-f]{64}$/, `${source.id} is pinned`);
    assert.ok(stored.has(source.id), `${source.id} has a canonical storage entry`);
    if (source.archive) {
      assert.deepEqual(record.archiveMember, { archive: source.archive, path: source.path });
      assert.match(records.get(source.archive).source.sha256, /^[0-9a-f]{64}$/, `${source.archive} is pinned`);
    } else {
      assert.equal(record.source.path, source.path);
    }
  }
  // The catalog tags what the bundles of this repository use; a kit elsewhere names its sources itself.
  if (!recipe.recipeRoot) for (const cue of recipe.cues) for (const clip of cue.clips) for (const layer of clip.layers) {
    assert.ok(records.get(layer.source.id).tags.includes(cueTag(cue.kind)), `${layer.source.id} carries ${cueTag(cue.kind)}`);
  }
}

/** Why the recipe can't be built here, or false. Hydrated storage is mandatory with ASSET_TOOLING_REQUIRE_HYDRATED_STORAGE=1. */
export async function buildSkipReason(recipe: SoundBundleRecipe): Promise<string | false> {
  const pointers: string[] = [];
  for (const source of recipeSources(recipe)) {
    if (recipe.recordings?.[source.archive ?? source.id]) continue;
    const entry = storage.entries.find((candidate) => candidate.sourceId === source.id)!;
    if ((await readFile(path.join(root, entry.path))).subarray(0, 64).toString().startsWith("version https://git-lfs.github.com/spec/v1")) pointers.push(entry.path);
  }
  if (process.env.ASSET_TOOLING_REQUIRE_HYDRATED_STORAGE === "1") assert.deepEqual(pointers, []);
  if (pointers.length) return `requires hydrated ${recipe.release} members (git lfs pull)`;
  return spawnSync("ffmpeg", ["-version"]).status === 0 ? false : "requires FFmpeg";
}

/** A click is a step out of line with the sound around it: from the last frame to the first, none is larger than 99.9% of the clip's own. */
function assertSeamless(samples: Int16Array, id: string) {
  const at = (index: number) => samples[(index + samples.length) % samples.length]!;
  const step = (index: number) => Math.abs(at(index) - at(index - 1)), bend = (index: number) => Math.abs(at(index + 1) - 2 * at(index) + at(index - 1));
  for (const measure of [step, bend]) {
    const inside = Array.from({ length: samples.length - 3 }, (_, index) => measure(index + 2)).sort((a, b) => a - b);
    assert.ok(Math.max(measure(-1), measure(0)) <= inside[Math.floor(inside.length * 0.999)]!, `${id} loops without a click`);
  }
}

/** Two builds pack the same bytes, and the bundle, its clips, its descriptor and its SoundManifest agree. */
export async function assertBundleBuild(recipe: SoundBundleRecipe) {
  const { release, rules } = recipe;
  const frames = (ms: number) => msToFrames(ms, rules.sampleRate);
  const out = await mkdtemp(path.join(os.tmpdir(), `${release}-`)), again = await mkdtemp(path.join(os.tmpdir(), `${release}-`));
  try {
    const result = await buildSoundBundle(recipe, { outDir: out });
    assert.equal((await buildSoundBundle(recipe, { outDir: again })).tarSha256, result.tarSha256, "rebuilds are byte-identical");
    const checked = await verifyAssetBundleTar(await readFile(result.tar), { sha256: result.tarSha256, ref: result.exportRef });
    assert.equal(checked.manifest.profile, AUDIO_BUNDLE_PROFILE);
    const { manifest } = await verifyAssetBundle(result.bundleDir, result.exportRef, { profile: AUDIO_BUNDLE_PROFILE });

    const descriptor = JSON.parse((await readAssetBundleAsset(result.bundleDir, manifest, descriptorKey(release), SOUND_BUNDLE_VARIANT)).toString("utf8"));
    const schema = await readJson(`schemas/${recipe.descriptorSchema}.schema.json`);
    assert.deepEqual(conforms(schema, descriptor, schema), []);
    assert.deepEqual(descriptor, result.descriptor);

    for (const [index, cue] of descriptor.cues.entries()) for (const clip of cue.clips) {
      const bytes = await readAssetBundleAsset(result.bundleDir, manifest, clip.key, SOUND_BUNDLE_VARIANT);
      const audio = decodePcmWav(bytes);
      assert.equal(audio.sampleRate, rules.sampleRate);
      assert.equal(audio.channels, 1);
      assert.equal(audio.sourceBitsPerSample, 16);
      assert.equal(audio.samples.length, clip.frameCount);
      assert.ok(Math.abs(peakOf(audio.samples) - rules.peakTarget) <= 2, `${clip.id} peaks at ${rules.peakTargetDbfs} dBFS`);
      assert.ok(clip.durationMs <= cue.durationTargetMs[1], `${clip.id} fits its cue maximum`);
      if (cue.loop) {
        assert.deepEqual(clip.loop, { startFrame: 0, endFrame: clip.frameCount });
        assertSeamless(audio.samples, clip.id);
      } else {
        let onset = 0;
        while (Math.abs(audio.samples[onset]!) < rules.peakTarget / rules.onsetDivisor) onset += 1;
        assert.ok(onset < frames(5 + (recipe.cues[index]!.fades?.fadeInMs ?? 0)), `${clip.id} starts within 5 ms of its transient, or of the fade it asks for`);
      }
      assert.equal(clip.path, manifest.assets.find((entry) => entry.key === clip.key)!.path);
    }

    const soundManifest = JSON.parse((await readAssetBundleAsset(result.bundleDir, manifest, soundManifestKey(release), SOUND_BUNDLE_VARIANT)).toString("utf8"));
    const { attenuation } = recipe;
    assert.deepEqual(Object.keys(soundManifest).sort(), [...(attenuation ? ["attenuation"] : []), "clips", "cues"]);
    assert.deepEqual(soundManifest.attenuation, attenuation && { min_distance: attenuation.minDistance, max_distance: attenuation.maxDistance });
    const clipIds = new Set(soundManifest.clips.map((clip: any) => clip.id));
    const files = new Set(manifest.assets.map((entry) => entry.path));
    for (const clip of soundManifest.clips) assert.ok(files.has(clip.source.url), `${clip.id} URL is a bundle file`);
    assert.deepEqual(soundManifest.cues.map((cue: any) => cue.variants), recipe.cues.map((cue) => cue.variants));
    assert.deepEqual(soundManifest.cues.map((cue: any) => [cue.loop, cue.fade_ms]), recipe.cues.map((cue) => cue.loop ? [true, cue.loop.fadeMs] : [undefined, undefined]));
    for (const { variants: _variants, loop: _loop, fade_ms: _fadeMs, ...cue } of soundManifest.cues) {
      assert.deepEqual(Object.keys(cue).sort(), ["bus", "clips", "cooldown_ms", "gain_db", "kind", "max_voices", "pitch_jitter", "priority", "spatial"]);
      assert.ok(cue.clips.length > 0 && cue.clips.every((id: string) => clipIds.has(id)));
    }
    return result;
  } finally {
    await rm(out, { recursive: true, force: true });
    await rm(again, { recursive: true, force: true });
  }
}
