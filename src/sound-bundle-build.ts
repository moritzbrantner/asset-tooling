// Build and pack a sound bundle from its recipe (src/sound-bundle.ts, docs/sound-bundles.md). Needs FFmpeg
// (audio.decode@1) and the hydrated Git LFS members under assets/canonical/. Every clip is decoded to mono, layered
// (audio.mix@1), trimmed (audio.trim@1), faded (audio.fade@1) or crossfaded into a seamless loop, and normalised
// (audio.gain@1). The clips, the descriptor and a game-audio SoundManifest are exported as an audio-wav-v1 bundle
// (asset.bundle@5) and packed to <directory>/<release>.tar (+ .sha256), next to export.ref.json, lineage.json and
// plainly named review copies under <directory>/review/.
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { AUDIO_BUNDLE_PROFILE, exportAssetBundle } from "./asset-bundle.js";
import { ASSET_BUNDLE_REF_FILE, readAssetBundleTar } from "./asset-bundle-pack.js";
import { resolveAssetObject, storeAssetObject } from "./asset-store.js";
import { createCanonicalAudioMetadata, decodePcmWav, encodeCanonicalPcm16Wav } from "./audio.js";
import { executeAudioDecodeOperation } from "./audio-codec-operations.js";
import { executeAudioFadeOperation, executeAudioGainOperation, executeAudioMixOperation, executeAudioTrimOperation } from "./audio-operations.js";
import { canonicalJson } from "./canonical.js";
import { createAssetCatalog } from "./catalog.js";
import { importAssetCatalogStorageSource } from "./catalog-storage.js";
import { extractZipMember } from "./catalog-zip.js";
import { sha256Bytes } from "./hash.js";
import type { AssetOperationResult, AssetRef } from "./operations.js";
import {
  cueTag, decodeRate, fadeFrames, loopWindow, loudness, msToFrames, normaliseGain, peakOf, recipeSources, trimWindow,
  type SoundBundleRecipe, type SoundClip, type SoundCue, type SoundLayer, type SoundLoopWindow,
} from "./sound-bundle.ts";
import { fetchRecording, recordingMediaType } from "./sound-recordings.ts";

type Json = Record<string, any>;
const REPOSITORY_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

export const SOUND_BUNDLE_VARIANT = "default";
export const descriptorKey = (release: string) => `${release}.descriptor`;
export const soundManifestKey = (release: string) => `${release}.sound-manifest`;

const output = (result: AssetOperationResult): AssetRef => {
  const ref = result.outputs.output;
  if (!ref || Array.isArray(ref)) throw new Error("audio operation has no single output");
  return ref;
};
const samplesOf = async (root: string, ref: AssetRef) => decodePcmWav(await resolveAssetObject(root, ref)).samples;
const trim = async (root: string, source: AssetRef, startFrame: number, endFrame: number) =>
  output(await executeAudioTrimOperation(root, { parameters: { startFrame, endFrame }, inputs: { source } }));
const fade = async (root: string, source: AssetRef, fadeInFrames: number, fadeOutFrames: number) =>
  output(await executeAudioFadeOperation(root, { parameters: { fadeInFrames, fadeOutFrames }, inputs: { source } }));

/** A seamless loop: the window's span, with the audio that follows it faded out over its start (loopWindow). */
export async function bakeLoop(root: string, source: AssetRef, { startFrame, endFrame, crossfade }: SoundLoopWindow) {
  const body = await fade(root, await trim(root, source, startFrame, endFrame), crossfade.fadeFrames, 0);
  const lead = await fade(root, await trim(root, source, endFrame, endFrame + crossfade.frames), 0, crossfade.fadeFrames);
  const pcm = output(await executeAudioMixOperation(root, { parameters: { tracks: [{ startFrame: 0 }, { startFrame: 0 }] }, inputs: { sources: [body, lead] } }));
  return { pcm, cut: false, processing: { trim: { startFrame, endFrame }, crossfade } as Json };
}

export async function buildSoundBundle(recipe: SoundBundleRecipe, { outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const { release, rules } = recipe;
  const frames = (ms: number) => msToFrames(ms, rules.sampleRate);
  const ms = (count: number) => Math.round((count * 10_000) / rules.sampleRate) / 10;
  const root = path.resolve(outDir);
  await mkdir(path.join(root, "review"), { recursive: true });
  const readJson = async (file: string) => JSON.parse(await readFile(path.join(REPOSITORY_ROOT, file), "utf8"));
  const [providers, sources, storage] = await Promise.all(["providers", "sources", "storage"].map((name) => readJson(`catalog/${name}.json`)));
  const catalog = createAssetCatalog({ providers: providers.providers, sources: sources.sources });
  const records = new Map<string, Json>(sources.sources.map((record: Json) => [record.id, record]));

  const used = recipeSources(recipe);
  const usedOrigins = new Set(used.map((source) => source.archive ?? source.id));
  if (new Set(recipe.origins).size !== recipe.origins.length || recipe.origins.length !== usedOrigins.size || !recipe.origins.every((id) => usedOrigins.has(id))) {
    throw new Error(`${release}: origins must list exactly the archives and files its clips use: ${[...usedOrigins].join(", ")}`);
  }

  log(`decode ${used.length} sources to ${rules.sampleRate} Hz mono (audio.decode@1)`);
  const originals = new Map<string, AssetRef>(), decoded = new Map<string, AssetRef>();
  for (const { id, archive, path: member } of used) {
    const origin = archive ?? id, recording = recipe.recordings?.[origin];
    if (recording) {
      const { title, author, page, url, sha256, licenseNote } = recording, fetched = await fetchRecording(origin, recording), bytes = archive ? extractZipMember(fetched, member) : fetched;
      const record = { title, license: { spdx: "CC0-1.0", evidenceUrl: page }, metadata: { author, licenseNote } };
      records.set(origin, { ...record, id: origin, source: { url, sha256, byteLength: fetched.byteLength } });
      if (archive) records.set(id, { ...record, id, title: `${title}: ${path.basename(member)}`, archiveMember: { archive, path: member }, source: { sha256: sha256Bytes(bytes), byteLength: bytes.byteLength } });
      originals.set(id, (await storeAssetObject(root, { bytes, kind: "audio", mediaType: recordingMediaType(archive ? member : url) })).asset);
    } else {
      originals.set(id, (await importAssetCatalogStorageSource({ catalog, storage, sourceId: id, storageRoot: REPOSITORY_ROOT, objectStoreRoot: root })).asset as AssetRef);
    }
  }

  /** A source as mono PCM at the rules' rate. One that runs at another speed is decoded at `decodeRate` and relabelled. */
  async function decode(id: string, rate: number) {
    const key = `${id}@${rate}`, known = decoded.get(key);
    if (known) return known;
    const sampleRate = decodeRate(rate, rules.sampleRate);
    let pcm = output(await executeAudioDecodeOperation(root, { parameters: { sampleRate, channels: 1 }, inputs: { source: originals.get(id)! } }));
    if (sampleRate !== rules.sampleRate) {
      const { bytes, frameCount } = encodeCanonicalPcm16Wav({ sampleRate: rules.sampleRate, channels: 1, samples: await samplesOf(root, pcm) });
      const metadata = createCanonicalAudioMetadata({
        sampleRate: rules.sampleRate, channels: 1, frameCount,
        operation: { id: "sound-bundle.rate", version: "1" }, inputs: [{ port: "source", sha256: pcm.sha256 }],
      });
      pcm = (await storeAssetObject(root, { bytes, kind: "audio", mediaType: "audio/wav", metadata })).asset;
    }
    decoded.set(key, pcm);
    return pcm;
  }

  const provenance = (id: string) => {
    const record = records.get(id)!, archive = record.archiveMember ? records.get(record.archiveMember.archive)! : undefined;
    const origin = archive ?? record;
    return {
      sourceId: id, title: record.title, author: origin.metadata.author, license: record.license.spdx, evidenceUrl: record.license.evidenceUrl,
      url: origin.source.url, ...(archive ? { archive: { id: archive.id, sha256: archive.source.sha256, member: record.archiveMember.path } } : {}),
      sha256: record.source.sha256, byteLength: record.source.byteLength,
      ...(origin.metadata.licenseNote ? { licenseNote: origin.metadata.licenseNote } : {}),
    };
  };

  async function layerPcm(layer: SoundLayer) {
    const rate = layer.rate ?? 1, pcm = await decode(layer.source.id, rate);
    if (!layer.regionMs) return pcm;
    return trim(root, pcm, frames(layer.regionMs[0] / rate), frames(layer.regionMs[1] / rate));
  }

  /** A one-shot: trimmed to its sound and faded at its edges. */
  async function shapeOneShot(mixed: AssetRef, cue: SoundCue) {
    const window = trimWindow(await samplesOf(root, mixed), cue.durationMs[1], rules);
    const fades = fadeFrames(window.endFrame - window.startFrame, window.cut, { ...rules, ...cue.fades });
    const pcm = await fade(root, await trim(root, mixed, window.startFrame, window.endFrame), fades.fadeInFrames, fades.fadeOutFrames);
    return { pcm, cut: window.cut, processing: { trim: { startFrame: window.startFrame, endFrame: window.endFrame }, fade: fades } as Json };
  }

  async function buildClip(cue: SoundCue, clip: SoundClip) {
    if (Boolean(cue.loop) !== Boolean(clip.loop)) throw new Error(`${clip.id}: exactly the clips of a looping cue have a loop`);
    const layers: (SoundLayer & { pcm: AssetRef })[] = [];
    for (const layer of clip.layers) layers.push({ ...layer, pcm: await layerPcm(layer) });
    const mixed = layers.length === 1 && !layers[0]!.offsetMs && !layers[0]!.gain ? layers[0]!.pcm : output(await executeAudioMixOperation(root, {
      parameters: { tracks: layers.map((layer) => ({ startFrame: frames(layer.offsetMs ?? 0), gainNumerator: layer.gain?.[0] ?? 1, gainDenominator: layer.gain?.[1] ?? 1 })) },
      inputs: { sources: layers.map((layer) => layer.pcm) },
    }));
    const shaped = clip.loop ? await bakeLoop(root, mixed, loopWindow(await samplesOf(root, mixed), clip.loop, cue.bus, rules)) : await shapeOneShot(mixed, cue);
    const gain = normaliseGain(peakOf(await samplesOf(root, shaped.pcm)), rules);
    const final = output(await executeAudioGainOperation(root, { parameters: gain, inputs: { source: shaped.pcm } }));
    const bytes = await resolveAssetObject(root, final), samples = decodePcmWav(bytes).samples;
    await writeFile(path.join(root, "review", `${clip.id}.wav`), bytes);
    return {
      asset: final,
      entry: {
        id: clip.id, key: `sfx.${clip.id}`, path: `assets/${final.sha256}.wav`, sha256: final.sha256, byteLength: final.byteLength,
        frameCount: samples.length, durationMs: ms(samples.length), ...loudness(samples), cut: shaped.cut,
        // game-audio repeats the whole clip, so the loop points are its first frame and its end.
        ...(clip.loop ? { loop: { startFrame: 0, endFrame: samples.length } } : {}),
        processing: { ...shaped.processing, gain },
        layers: clip.layers.map((layer) => ({
          ...provenance(layer.source.id), ...(layer.regionMs ? { regionMs: layer.regionMs } : {}), ...(layer.rate ? { rate: layer.rate } : {}), offsetMs: layer.offsetMs ?? 0, gain: layer.gain ?? [1, 1],
        })),
      },
    };
  }

  const clipAssets: { key: string; asset: AssetRef }[] = [];
  const cues: Json[] = [];
  for (const cue of recipe.cues) {
    log(`build ${cue.kind} (${cue.clips.length} clip${cue.clips.length === 1 ? "" : "s"})`);
    const clips: Json[] = [];
    for (const clip of cue.clips) {
      const built = await buildClip(cue, clip);
      clipAssets.push({ key: built.entry.key, asset: built.asset });
      clips.push(built.entry);
    }
    cues.push({
      kind: cue.kind, tag: cueTag(cue.kind), event: cue.event, sound: cue.sound, bus: cue.bus, spatial: cue.spatial, priority: cue.priority,
      maxVoices: cue.maxVoices, cooldownMs: cue.cooldownMs, gainDb: cue.gainDb ?? 0, pitchJitter: cue.pitchJitter,
      ...(cue.variants ? { variants: cue.variants } : {}), ...(cue.loop ? { loop: cue.loop } : {}), durationTargetMs: cue.durationMs, clips,
    });
  }

  const descriptor = {
    schema: recipe.descriptorSchema, release, soundManifest: soundManifestKey(release),
    format: { mediaType: "audio/wav", codec: "pcm-s16le", sampleRate: rules.sampleRate, channels: 1, peakTarget: rules.peakTarget, peakTargetDbfs: rules.peakTargetDbfs },
    cues,
    archives: recipe.origins.map((id) => {
      const record = records.get(id)!;
      return {
        id, title: record.title, author: record.metadata.author, url: record.source.url, evidenceUrl: record.license.evidenceUrl, license: record.license.spdx,
        sha256: record.source.sha256, byteLength: record.source.byteLength,
      };
    }),
    sources: used.map((source) => source.id).sort().map(provenance),
  };
  // Directly loadable by game-audio's SoundManifest::from_json; clip URLs are relative to the extracted bundle.
  const soundManifest = {
    ...(recipe.attenuation ? { attenuation: { min_distance: recipe.attenuation.minDistance, max_distance: recipe.attenuation.maxDistance } } : {}),
    clips: cues.flatMap((cue) => cue.clips.map((clip: Json) => ({ id: clip.id, source: { url: clip.path } }))),
    cues: cues.map((cue) => ({
      kind: cue.kind, clips: cue.clips.map((clip: Json) => clip.id), ...(cue.variants ? { variants: cue.variants } : {}), bus: cue.bus, priority: cue.priority,
      max_voices: cue.maxVoices, cooldown_ms: cue.cooldownMs, gain_db: cue.gainDb, pitch_jitter: cue.pitchJitter, spatial: cue.spatial,
      ...(cue.loop ? { loop: true, fade_ms: cue.loop.fadeMs } : {}),
    })),
  };
  const descriptorBytes = Buffer.from(`${canonicalJson(descriptor)}\n`), soundManifestBytes = Buffer.from(`${canonicalJson(soundManifest)}\n`);
  const descriptorAsset = (await storeAssetObject(root, { bytes: descriptorBytes, kind: "descriptor", mediaType: "application/json" })).asset;
  const soundManifestAsset = (await storeAssetObject(root, { bytes: soundManifestBytes, kind: "descriptor", mediaType: "application/json" })).asset;
  await writeFile(path.join(root, `${release}.descriptor.json`), descriptorBytes);
  await writeFile(path.join(root, "sound-manifest.json"), soundManifestBytes);

  log("export audio-wav-v1 bundle (asset.bundle@5)");
  const bundleDir = path.join(root, "bundle");
  const selected = [...clipAssets, { key: descriptorKey(release), asset: descriptorAsset }, { key: soundManifestKey(release), asset: soundManifestAsset }];
  await exportAssetBundle(root, bundleDir, {
    parameters: { profile: AUDIO_BUNDLE_PROFILE, assets: selected.map(({ key }) => ({ key, variant: SOUND_BUNDLE_VARIANT })) },
    inputs: { assets: selected.map(({ asset }) => asset) },
  });
  const tarPath = path.join(root, `${release}.tar`);
  log("pack release tar (scripts/pack-asset-bundle.ts)");
  const pack = Bun.spawnSync(["bun", path.join(REPOSITORY_ROOT, "scripts/pack-asset-bundle.ts"), bundleDir, tarPath], { stdout: "pipe", stderr: "pipe" });
  if (pack.exitCode !== 0) throw new Error(`pack-asset-bundle failed: ${pack.stderr.toString()}`);
  const packed = JSON.parse(pack.stdout.toString());
  const refEntry = readAssetBundleTar(await readFile(tarPath)).find((entry) => entry.path === ASSET_BUNDLE_REF_FILE);
  if (!refEntry) throw new Error(`packed tar has no ${ASSET_BUNDLE_REF_FILE}`);
  const exportRefPath = path.join(root, ASSET_BUNDLE_REF_FILE);
  await writeFile(exportRefPath, refEntry.bytes);
  const lineage = {
    recipe: { source: recipe.recipeSource, sha256: sha256Bytes(await readFile(path.join(recipe.recipeRoot ?? REPOSITORY_ROOT, recipe.recipeSource))) },
    provenance: "CC0 catalog sources decoded with FFmpeg, then layered, trimmed, faded or looped, and normalised with the builtin PCM-16 operations",
    release, tar: { sha256: packed.sha256 as string, byteLength: packed.byteLength as number },
    descriptor: descriptorAsset, soundManifest: soundManifestAsset,
    clips: Object.fromEntries(clipAssets.map(({ key, asset }) => [key, asset])),
  };
  await writeFile(path.join(root, "lineage.json"), `${JSON.stringify(lineage, null, 2)}\n`);
  return {
    bundleDir, tar: tarPath, tarSha256: packed.sha256 as string, tarByteLength: packed.byteLength as number, descriptor, soundManifest,
    exportRef: JSON.parse(Buffer.from(refEntry.bytes).toString("utf8")) as Json, exportRefPath, lineage,
  };
}

/** The command line of a sound bundle's build script: `bun scripts/build-<release>.ts --out <directory>`. */
export async function soundBundleCli(recipe: SoundBundleRecipe): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== "--out") {
    console.error(`Usage: bun scripts/build-${recipe.release}.ts --out <directory>`);
    process.exit(2);
  }
  try {
    const result = await buildSoundBundle(recipe, { outDir: args[1]!, log: (line) => console.error(`[${recipe.release}] ${line}`) });
    console.log(JSON.stringify({ bundle: result.bundleDir, tar: result.tar, tarSha256: result.tarSha256, tarByteLength: result.tarByteLength, exportRef: result.exportRef }, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exit(1);
  }
}
