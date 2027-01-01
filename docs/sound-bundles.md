# Sound bundles

A sound bundle is a set of CC0 clips, one-shots or loops, packed as one rolling release for a game that plays them through [game-audio](https://github.com/moritzbrantner/game-audio). A bundle is a recipe, which is data; one shared builder does the work.

| Release | Recipe | Consumer |
| --- | --- | --- |
| [`combat-sounds`](https://github.com/moenarch-games/kit-effects/blob/main/kits/combat-sounds.md) | [`kits/combat-sounds.ts`](https://github.com/moenarch-games/kit-effects/blob/main/kits/combat-sounds.ts) | mmorpg; made for arpg |
| [`zoo-sounds`](https://github.com/moenarch-games/zoo/blob/main/kits/zoo-sounds.md) | [`kits/zoo-sounds.ts`](https://github.com/moenarch-games/zoo/blob/main/kits/zoo-sounds.ts) | Zoo ([zoo#121](https://github.com/moenarch-games/zoo/issues/121)) |
| [`zoo-ambience`](https://github.com/moenarch-games/zoo/blob/main/kits/zoo-ambience.md) | [`kits/zoo-ambience.ts`](https://github.com/moenarch-games/zoo/blob/main/kits/zoo-ambience.ts) | made for Zoo: looping beds and music |
| [`sounds`](https://github.com/moenarch-games/shooter/blob/main/kits/sounds.md) | [`kits/sounds.ts`](https://github.com/moenarch-games/shooter/blob/main/kits/sounds.ts) | Shooter |

The bundle owns the clips, their licences and a suggested mix. The game owns playback, which event plays which cue, voice limits at runtime and spatialisation.

## The recipe

[`src/sound-bundle.ts`](../src/sound-bundle.ts) defines `SoundBundleRecipe`:

- `release`, `recipeSource` and `descriptorSchema`. The tar, the descriptor and the bundle keys are named after the release.
- `rules`: the sample rate, the peak target, the onset and tail thresholds, and the fade lengths. `SOUND_RULES` holds the defaults; a bundle overrides what it needs.
- `origins`: the archives and single files the clips come from. The build fails if the list doesn't match what the clips use.
- Optional `recordings`: origins that are not in the catalog, by id, each with its title, author, address, licence page and checksum. An origin is a single file or a zip archive. The build fetches them once into `.artifacts/recordings` ([`src/sound-recordings.ts`](../src/sound-recordings.ts)) and checks them, so a kit elsewhere stores no recording here. They must be CC0 as well. [`src/sound-library.ts`](../src/sound-library.ts) names 26 of them, OpenGameArt packs and single files, that the games' kits share; `gameSounds` there fills in a recipe's `origins` and `recordings`.
- `cues[]`: the cue kind, what it stands for, its game-audio fields (`bus`, `priority`, `maxVoices`, `cooldownMs`, `gainDb`, `pitchJitter`, `spatial`, optional `variants`), its duration range, optional `fades` that override the rules for that cue, an optional `loop`, and its clips.
- Optional `attenuation`: the distance fade for spatial cues, written to the SoundManifest.
- Each clip has one or more `layers`: a catalog source, an optional `regionMs` span of it, an optional `rate` that runs it faster and higher or slower and lower, an `offsetMs` and a rational `gain`.

## Processing

[`src/sound-bundle-build.ts`](../src/sound-bundle-build.ts) runs the same steps for every one-shot:

1. **Decode.** `audio.decode@1` uses FFmpeg (bit-exact flags) to produce mono PCM at the rules' rate.
2. **Layer.** `audio.trim@1` takes a layer's region, if it has one. `audio.mix@1` combines the layers.
3. **Trim.** The clip starts just before the onset, so the transient is under 5 ms in, and ends just after the tail. It is cut at its cue's maximum duration.
4. **Fade.** A short fade-in, and a fade-out that is longer when the clip was cut.
5. **Normalise.** `audio.gain@1` brings the peak to the rules' target, about −3 dBFS.

Every clip peaks at the same level, so the mix is `gainDb` alone. The operations are the deterministic PCM-16 ones from [audio.md](audio.md), and a rebuild packs the same tar bytes.

### Looping cues

A cue with `loop: { fadeMs }` repeats until the game stops it, then fades out over `fadeMs`. Each of its clips names a `loop`: the `regionMs` of its mixed layers to repeat, and a `crossfadeMs`. Steps 3 and 4 are then replaced:

1. **Cut.** The start and end move to the nearest rising zero crossings. A silent first frame counts as one.
2. **Crossfade.** The audio after the end is faded out over the clip's start, so the last frame runs on into the first as the source does. The layers must be `crossfadeMs` longer than the region.

On the `ambience` bus the two fades overlap, which keeps the level steady between unrelated stretches of a recording. On the `music` bus they are plain, so cut music a whole number of bars apart and keep the crossfade to a few milliseconds.

game-audio repeats the whole clip, so the loop frames are the clip's first frame and its end. They are in the descriptor, and the SoundManifest cue gets `"loop": true` and `fade_ms`. This needs game-audio `b16dc0e` ([game-audio#23](https://github.com/moritzbrantner/game-audio/issues/23)) or later.

## Output

`bun scripts/build-<release>.ts --out <directory>` needs FFmpeg and the hydrated members (`git lfs pull --include="assets/canonical/kenney.*,assets/canonical/opengameart.*,assets/canonical/freesound.*"`). It writes `<release>.tar` and `.sha256`, `export.ref.json`, `lineage.json`, `<release>.descriptor.json`, `sound-manifest.json`, and `review/<clip id>.wav` for listening.

The tar is an [`audio-wav-v1`](asset-bundles.md#audio-wav-profile) package. Besides the clips it holds two JSON entries, both with the variant `default`:

- **`<release>.descriptor`** has every clip's file, hash, duration, loudness, processing and per-layer provenance: catalog source, author, licence, evidence URL, archive pin and member path. New bundles use [`sound-bundle-descriptor-v2`](../schemas/sound-bundle-descriptor-v2.schema.json), which adds looping cues, their buses and 22.05 kHz; `zoo-sounds` and `shooter-sounds` use [version 1](../schemas/sound-bundle-descriptor-v1.schema.json). `combat-sounds` keeps its older [`combat-sounds-descriptor-v1`](../schemas/combat-sounds-descriptor-v1.schema.json), so its published bytes don't change.
- **`<release>.sound-manifest`** is JSON that game-audio's `SoundManifest::from_json` accepts as is. Each clip URL is its path in the extracted bundle.

## Adding a bundle

1. Name the sources as `recordings`, or register and [promote](catalog.md#promoting-from-a-local-file) them if several bundles share them. They must be CC0 and free without an account; try Kenney first. Tag each registered one with the bundle's name and the `sfx.*` tag of every cue that uses it.
2. Write `src/<release>.ts` with the recipe, `scripts/build-<release>.ts` that passes it to `soundBundleCli`, and `releases/<release>.json` with `"lfs": true`.
3. Add `kits/test/<release>.test.ts` beside the recipe, using [`test/sound-bundle-checks.ts`](../test/sound-bundle-checks.ts), and `kits/<release>.md` listing every clip with its source.
4. Mark the release as audio in `review/production-studio/releases.json` and `src/style-conformance-greyhaven.json`.
5. Listen to the `review/` WAVs. Nothing in the tests says a clip sounds right.
