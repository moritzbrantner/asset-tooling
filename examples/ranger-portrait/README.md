# Ranger portrait and walk sprites

You need the pinned Blender configured (`ASSET_TOOLING_BLENDER`) and `gh` authenticated. Then run:

```bash
bun examples/ranger-portrait/build.ts                  # downloads the needed release files
bun examples/ranger-portrait/build.ts --release <dir>  # or reads them from <dir>
```

The source is the shipped male Ranger (#110) from the rolling `humanoid-ranger-male` release: the `default` figure, its `.bin` and KTX2 textures, the base clip library and the appearance descriptor. `makeBlenderReadable` ([render-derivatives.md](../../docs/render-derivatives.md#shipped-kits-the-blender-readable-copy)) produces a self-contained PNG-textured GLB with `Idle_Loop` and `Walk_Loop` attached. The eyebrows take the appearance's `tint.brown` hair tint.

The example produces:

- **Portrait:** a cropped front bust at `Idle_Loop` 1 s.
- **Walk sprites:** east, north, south and west × eight `Walk_Loop` times (32 transparent 112 × 208 PNGs). They share one world frame with a ground pivot, and the existing sprite-atlas operation packs them.

Every render goes through the ordinary spec/receipt boundary and is verified by replay. The copy's AssetRef records the release file hashes and the conversion report. The outputs are disposable and go under `.artifacts/ranger-portrait/`. This is a producer comparison camera, not a game-camera approval.
