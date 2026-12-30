# Railway kit

Early steam railway for [Railhead](https://github.com/moenarch-games/railhead) ([#1362](https://github.com/moritzbrantner/asset-tooling/issues/1362)), built to the [kit standard](kit-standard.md). It is one rolling release, `railway-kit` (`railway.kit.tar`): 57 pieces on one opaque material. The recipes are [`railway_kit.py`](../adapters/blender/railway_kit.py) (the pieces) and [`railway_atlas.py`](../adapters/blender/railway_atlas.py) (their atlas, painted with numpy). Nothing in it comes from a third party.

[kit-places](https://github.com/moenarch-games/kit-places) copies the release every hour, and Railhead downloads it there. How to use the kit is in [its guide](https://github.com/moenarch-games/kit-places/blob/main/kits/railway-kit/README.md): style, frame, measures, placement, cost and pictures. This page is about building it; a change to a piece's frame, measures or placement also changes the guide.

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-railway-kit.ts [--textures full|half] --out <directory>
```

[`scripts/build-railway-kit.ts`](../scripts/build-railway-kit.ts) paints the atlas in one run, then builds every piece and level in a run of its own that takes the atlas pages as inputs. It needs KTX-Software's `ktx` CLI, but no network, GPU or LFS payloads.

Pieces are modelled directly and not baked [high to low](high-to-low.md). At the closest camera a pixel covers more than 4 cm of the ground, so relief a bake would carry (1–2 cm) can't be seen. Relief that can be seen, such as sleepers, straps, stakes and copings, is modelled. The occlusion of each piece against itself and the ground is computed per corner and ships in `COLOR_0`.

## Edit

Every piece is one function in the recipe and registered in `BUILDERS`; `Part` holds the shapes they share (boxes, beams, lathes, saddle roofs, windows). A surface names a cell of the atlas (`CELLS`), a picture (`DECALS`) or a plain colour (`PAINTS`). At lower levels every cell becomes its mean colour. To see a change, run the recipe in a live Blender, in its own scene:

```python
import bpy, runpy
kit = runpy.run_path("adapters/blender/railway_kit.py")
kit["use_common"](runpy.run_path("adapters/blender/kit_common.py"))
kit["use_atlas"](runpy.run_path("adapters/blender/railway_atlas.py"))
images = [bpy.data.images.load(page) for page in ("<colour page>", "<packed page>")]
images[1].colorspace_settings.name = "Non-Color"
kit["build"]("engine", bpy.context.scene.collection, 0, images)
```

Review images are in [`review/railway-kit/`](../review/railway-kit/): among them `signals.jpg`, `junction.jpg`, `diamond.jpg`, `over-crossing.jpg`, `double-station.jpg` and `track-pieces.jpg` for the parts of a busy main line, and `tunnel-pieces.jpg`, `tunnel-mouth.jpg` and `tunnel-double.jpg` for the tunnels.
