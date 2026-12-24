# Railway kit

Early steam railway for [Railhead](https://github.com/moenarch-games/railhead) ([#1362](https://github.com/moritzbrantner/asset-tooling/issues/1362)), built to the [kit standard](kit-standard.md): an engine and tender, five wagons with their loads, track, stations, bridge parts, five industries, a town and its church, and four trees. It is one rolling release, `railway-kit` (`railway.kit.tar`): 38 pieces on one opaque material. The recipes are [`railway_kit.py`](../adapters/blender/railway_kit.py) (the pieces) and [`railway_atlas.py`](../adapters/blender/railway_atlas.py) (their atlas, painted with numpy). Nothing in it comes from a third party.

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-railway-kit.ts [--textures full|half] --out <directory>
```

[`scripts/build-railway-kit.ts`](../scripts/build-railway-kit.ts) paints the atlas in one run, then builds every piece and level in a run of its own that takes the atlas pages as inputs. It needs KTX-Software's `ktx` CLI, but no network, GPU or LFS payloads.

## Style

The player looks at a whole valley from 70 m to 3,600 m, mostly 250–1,200 m, so shape and colour do the work:

- **Vehicles** tell their cargo by outline and colour: a red and cream coach, a low open wagon with stakes for timber, a rust-red ore wagon, a black coal wagon with raised ends, and a pale van with a round roof. The engine is green with a brass dome, red wheels and a tall chimney.
- **Industries** each own a silhouette: wheels over a timber headframe and red spoil (iron mine), two black headframes and a black tip (colliery), stone furnaces and stacks (ironworks), a long open shed among stacks of boards (sawmill), a clearing of stumps and logs (forest camp).
- **Towns** mix six houses that differ in height, plan, wall and roof.

Pieces are modelled directly and not baked [high to low](high-to-low.md). At the closest camera a pixel covers more than 4 cm of the ground, so relief a bake would carry (1–2 cm) can't be seen. Relief that can be seen, such as sleepers, straps, stakes and copings, is modelled. The occlusion of each piece against itself and the ground is computed per corner and ships in `COLOR_0`.

## Frame

Metres, +Y up, right-handed. **+X** is a vehicle's front, the way along the track, and an industry's front. **+Z** is the front of a station and of a town's house. Each key is `railway.<piece>`, and the descriptor's `origin` says what y = 0 is:

| `origin` | y = 0 | Pieces |
| --- | --- | --- |
| `rails` | the rails' top, at mid length | `engine`, `tender`, `wagon.*`, `load.*` |
| `bed` | the bed under the ballast; the rails' top is `railTop` above it | `track.*`, `station.platform`, `station.platform-end`, `station.house`, `bridge.arch`, `.girder`, `.truss`, `.abutment` |
| `ground` | the ground; foundations reach about 1 m below it | `station.water-tower`, `site.*`, `town.*`, `tree.*` |
| `foot` | the foot of a course | `bridge.pier` |

## Measures

The descriptor (the `railway-kit-descriptor` attachment on `railway.engine`) carries them in `measures`:

| Measure | Value |
| --- | --- |
| `gauge`, `railTop`, `couplingHeight` | 2.5 (wide on purpose: a true gauge vanishes at this distance), 0.9, 1.15 above the rails |
| `lengths` | buffer to buffer: engine 13, tender 9, every wagon 14 |
| `track` | 10, one unit of `track.straight` |
| `platform` | a unit is 15 long; its edge is 2.85 from the track's middle, its own middle `trackMiddle` 6.2; `top` 1.32 above the bed |
| `bridge` | spans: arch 16, girder 30, truss bay 10; a pier's course 4; a pier ends `archSeat` 8 or `girderSeat` 2.6 below the bed |

Pieces add their own: `axles` and `wheelRadii`, `chimney` (where smoke leaves), `load` (where a load lies and its size), `loading` (where an industry loads), `doors`, `seat` and `bed`.

## Placement

- **Trains:** couple vehicles buffer to buffer. A `load.*` shares its wagon's origin.
- **Track:** bend `track.straight` along the line, one unit per ten metres. A unit's rails and ballast are straight, so on a 120 m curve they leave the line by at most 0.1 m.
- **Stations:** repeat `station.platform` beside the track, which runs on its +Z side. A `station.platform-end` meets a unit at its x = 0 and ramps towards +X; turn one half round for the other end. `station.house` stands on a platform's middle.
- **Bridges:** an arch and a girder run from one support to the next and may be scaled a little along X. Truss bays repeat, and stand on one pier per span. Piers repeat upwards from the ground. An abutment stands at each end and looks away from the bridge (+X towards the land).

Levels follow the descriptor's `lodSelection` and per-piece `lods`. A level that would not halve the triangles of the one before is not in the kit, so a piece has one to three.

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

**Cost:** one opaque material, one draw call per piece, 5.7 MB of texture memory (a 2048 px colour page, a 512 px roughness and metal page) and a 4.3 MB download, most of it geometry.

Review images are in [`review/railway-kit/`](../review/railway-kit/).
