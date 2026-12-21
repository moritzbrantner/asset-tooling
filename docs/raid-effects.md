# Raid Defense forestry and combat flipbooks

These are baked particle flipbooks and burst presets for Raid Defense's cosmetic feedback ([#136](https://github.com/moritzbrantner/asset-tooling/issues/136), consumer [raid-defense#37](https://github.com/moenarch-games/raid-defense/issues/37)). They cover wood chips and sawdust for a confirmed forestry harvest, a small pop for an arrow hit and a smoky blast for a cannon hit.

- **Style:** the chunky, flat-colour Zoo family that the [`raid-forest`](raid-forest.md) kit uses ([Atlas Decision 3.1.4](decisions/atlas.md#decision-314--raid-defense-forests-zoo-family-trees-in-a-four-stage-kit)). The chips share the Zoo trunk colour and the raid-forest fresh-cut colour, so they match the stumps they fly from.
- **Source:** the frames in [`src/raid-effect-flipbooks.ts`](../src/raid-effect-flipbooks.ts). The shared deterministic 2D rasterizer [`src/effect-flipbook-raster.ts`](../src/effect-flipbook-raster.ts) draws them, as it does for the [Zoo](zoo-effects.md), [combat](combat-effects.md) and [reward](reward-effects.md) flipbooks. There is no randomness, no third-party art, no model, no Blender and no GPU.
- **Release:** one rolling release, `raid-effects` (Atlas Decision 7.1.5), never a numbered one.
- **Boundaries:** the effects are cosmetic data only. Raid Defense decides when a cue fires, from its own authoritative harvest and contact results, and places, plays and removes it. A particle never hits anything, never changes wood and never advances the simulation RNG.

## Build

```sh
bun scripts/build-raid-effects.ts --out <directory>
```

The build takes about a second. It writes:

- `<directory>/bundle/`: a `static-glb-png-v1` package (`asset.bundle@1`) of the four atlas PNGs;
- `<directory>/raid-effects.tar` and `.sha256`: the packed package, about 62 KB;
- `<directory>/raid-effects.descriptor.json`: the atlas layouts, presets and cue mapping;
- `<directory>/export.ref.json` and `lineage.json`;
- `<directory>/<name>.png`: the bare atlases (`wood-chips`, `sawdust`, `arrow-impact`, `cannon-impact`);
- `<directory>/review/<name>.png`: each atlas at 2× on a checkerboard, on Raid Defense's grass cell (`#263129`) and on its occupied earth cell (`#3f372e`), with the cell borders marked.

A rebuild packs the same tar bytes.

## Effects

Every atlas is 256×256: 4×4 cells of 64 px holding 16 frames, row-major from the top-left. Pixels are straight-alpha sRGB, and the `linear` filter is assumed. Each cell is transparent at least 2 px in from its border. Fully transparent texels keep the effect's rim colour in RGB, so linear filtering never leaves a fringe. Frame `k` shows normalized time `(k + 0.5) / 16`. Every effect fades out by its last frame. No texel's darkest channel reaches 240, so no frame flashes white. The whole set is four 256×256 RGBA textures, 1 MB of texture memory uncompressed.

| Key (variant `raid`) | Cue | Look | Scale (m) | `standard` | `subtle` |
| --- | --- | --- | --- | --- | --- |
| `wood-chips.flipbook` | `harvest` | One chunky chip of pale cut wood with a bark edge. It tumbles end over end and flips to its bark side | 0.1 | 7 particles, 0.6 s, speed 1.1–1.9 m/s, spread 0.8 rad, gravity −8, end scale 0.8, fade out | 3 particles, 0.5 s, speed 0.9–1.5 m/s, spread 0.7 rad |
| `sawdust.flipbook` | `harvest` | A low, wide puff of pale sawdust blobs that spreads sideways, settles and thins | 0.3 | 4 particles over 0.05 s, 0.6 s, speed 0.2–0.5 m/s, spread 1.3 rad, gravity −0.3, end scale 1.6 | 2 particles, 0.5 s, speed 0.15–0.4 m/s, end scale 1.4 |
| `arrow-impact.flipbook` | `arrowImpact` | A small amber hit star with a brown rim that pops, turns a little and shrinks, throwing out three short splinters | 0.24 | 2 particles, 0.3 s, speed 0.1–0.35 m/s, spread 0.6 rad, end scale 1.2 | 1 motionless particle, 0.26 s, end scale 1.1 |
| `cannon-impact.flipbook` | `cannonImpact` | A spiky orange flash under a billowing grey-brown smoke cloud that rises, spreads and thins, with dark debris thrown out | 0.6 | 5 particles over 0.05 s, 0.8 s, speed 0.3–0.9 m/s, spread 1.1 rad, gravity −0.5, end scale 1.7 | 2 particles, 0.65 s, speed 0.25–0.6 m/s, end scale 1.5 |

All presets point up (`direction: [0, 1, 0]`). Their shape is 3d-lab's `BurstPreset` (`compileBurst`), in seconds and metres with +Y up. One Raid Defense cell is 1 m. *Scale* is the recommended world quad size.

## Descriptor `raid-effects-descriptor-v1`

[`schemas/raid-effects-descriptor-v1.schema.json`](../schemas/raid-effects-descriptor-v1.schema.json) is the schema. Its effect entries have the shape of the [`combat-effects-descriptor-v1`](combat-effects.md#descriptor-combat-effects-descriptor-v1) ones, without `heavy` or `instances`. The top level adds:

- `playback`: plays once (`loop: false`), with frame time `(k + 0.5) / frameCount` and a blank last frame;
- `reducedMotion: "omit"`: with reduced motion or effects off, the game submits no effect. Every essential state (forest stage, tower, raider health) stays readable from the game's own presentation;
- `cues`: the effects each Raid Defense cue layers. `harvest` layers `wood-chips` and `sawdust`, at the worked forest tile. `arrowImpact` uses `arrow-impact`, and `cannonImpact` uses `cannon-impact`, each at the contact point. Each effect in a cue starts with its own preset at the cue's point.

The descriptor is not tied to one renderer. Raid Defense draws with react-three-fiber. It can play the bursts through 3d-lab's `frame.effects`, or with its own instanced, camera-facing quads that sample the atlas cell by frame time.

## Consumer use (Raid Defense)

Raid Defense downloads the rolling `raid-effects` release, pins it by the tar's SHA-256 and verifies it with `bun scripts/pack-asset-bundle.ts --verify raid-effects.tar --ref export.ref.json` ([asset-bundles.md](asset-bundles.md#release-distribution-and-consumer-pinning)). That is raid-defense#37's change, not this kit's. Its acceptance there includes the game camera, effects off, reduced motion, no replay of historic cues after a load, and a bounded number of live effects. Add the pins to [`consumers.json`](../consumers.json) when the game adopts the release.

## Extend

To add an effect, add its kind, palette, recipe and frame function in `src/raid-effect-flipbooks.ts`. Name it in a cue in `RAID_EFFECT_CUES`, and add its role to the schema's enum. A new cue also goes into the schema's `cues`. The test requires every effect to belong to a cue.

## Tests

`test/raid-effects.test.ts` runs in the ordinary `bun test` gate. It needs no Blender. It checks that:

- every preset is inside the bounds of 3d-lab's `compileBurst`, and `subtle` is lighter and no longer;
- every effect belongs to a cue, and every cue names existing effects;
- each atlas is a power of two with whole cells;
- every cell border is transparent with the declared hidden RGB;
- every frame but the last is visible and near the cell centre;
- every effect fades out by its last frame;
- no texel is near white;
- the chip is elongated, the sawdust is low and wide, and the cannon cloud covers far more than the arrow pop;
- the tar and the package verify, and the descriptor conforms to the schema;
- every packaged PNG decodes to exactly the baked pixels;
- an independent rebuild packs the same tar.

## Not covered here

- The Raid Defense integration and the owner's visual check at the game camera.
- A source-versus-baked comparison through a runtime evaluator: the flipbooks are baked artwork, and the motion belongs to the renderer.
