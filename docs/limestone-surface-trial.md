# Layered surface trial

[#567](https://github.com/moritzbrantner/asset-tooling/issues/567) asks whether nature and stone kits should keep shipping baked atlases, or geometry and masks over a shared material library that the game blends. `--surface layered` builds the second kind from the same recipe; `--surface baked`, the default, is the published kit and its bytes don't change.

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-limestone-rocks.ts --surface layered --out <directory>
```

- **Pieces:** the baked kit's meshes and LODs. [`limestone_rock_surface.py`](../adapters/blender/limestone_rock_surface.py) rebuilds each game mesh without the bake and keeps the sculpt's masks (the outcrops and the ledge take theirs from the reduced mesh of their steps), which move onto every level by nearest vertex as the `_SURFACE_MASK` vertex attribute: R soil, G moss, B grass, A cavity. The pieces lose their UVs, tangents and baked maps and share one untextured material, `limestone-rock-layered`.
- **Library:** one more bundle entry, `limestone-rocks.kit.surface-library`, with three tileable 1024 px materials graded to mmorpg's palette: `surface.limestone` (colour and a normal map from the height scan), `surface.moss` and `surface.soil`. Every layered kit would share it.
- **Weathering:** light, medium and heavy are thresholds on the moss mask and a cavity strength (`SURFACE_WEATHERING` in [`scripts/baked-rock-kit.ts`](../scripts/baked-rock-kit.ts)), in the descriptor's `surface` block with the blend order. No extra textures.
- **No release.** The trial publishes nothing; the game would need its own blend shader (mmorpg / 3d-lab) before it could use the layered kit.

### Measured

`bun scripts/measure-surface-trial.ts --baked <tar> --layered <tar>` puts both kits on a Greyhaven-like scatter of 258 rocks, renders each surface from the 12 m, 0.42 rad, 50° game camera and two wider ones, and writes [`review/limestone-rocks/surface-trial/`](../review/limestone-rocks/surface-trial/). The Pages site shows those results at `compare/limestone-surface/`, and the live scene when it's built with `ASSET_TOOLING_LIMESTONE_BAKED_TAR` and `ASSET_TOOLING_LIMESTONE_LAYERED_TAR`. The layered kit uses a reference triplanar blend written for that page, not the game's shader. Measured on 2026-11-10 in headless Chromium on the RTX 3060 Ti through ANGLE/Vulkan:

| | Baked | Layered |
| --- | --- | --- |
| Release tar | 7.06 MB | 2.83 MB, of which 1.70 MB is the shared library |
| Texture files | 4.52 MB, 3 textures | 1.70 MB, 4 textures, shared by every layered kit |
| Texture GPU memory | 12.0 MB (about 8 MB since #681 caps its normal map at 1024 px) | 5.33 MB, shared |
| Geometry files | 2.38 MB | 1.01 MB (no UVs or tangents) |
| Materials | 1 | 1; the blend binds the library's textures |
| Draw calls, game camera | 25 | 25 |
| Frame time, game camera | 0.32 ms | 0.24 ms (light, medium and heavy alike) |

Frame time is the median of 5 runs of 240 frames rendered back to back without vsync, rocks and ground only, no shadows: both are far inside the 16.7 ms of 60 FPS, so on this scene the choice is about memory and files, not frame time.

The cost diverges with the number of kits. Ten baked stone kits at 12 MB each take 120 MB of texture memory, and 360 MB with a light, medium and heavy atlas each. Ten layered kits take the 5.3 MB library once, plus their meshes, and weathering costs nothing.

What the layered kit loses is the sculpt's baked normal detail: the strata ledges and cracks read flatter, and the cavity mask, sampled per vertex, tens of centimetres apart, darkens in soft blotches instead of crisp cracks. Weathering thresholds only grow and shrink the moss on upward faces, because that's all the masks encode; at the game camera light and heavy differ modestly.

**Recommendation:** per kit. Scatter-scale natural stone (rocks, scree, cliffs, river stones) goes layered, since that's where the kit count grows with the continent and the look holds at gameplay distance. Hero and modular pieces seen close up (monuments, buildings) stay baked. A layered rock kit that needs its strata back could keep one small per-piece normal map without changing the rest. The owner accepted this on 2026-11-11 (#567), and [`kit-standard.md`](kit-standard.md#baked-or-layered-surfaces) records it.
