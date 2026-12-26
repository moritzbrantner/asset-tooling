# The badger, lynx and highland ram on the shared quadruped (#1298)

Not yet reviewed by the owner. See [the docs](../../docs/greyhaven-wildlife.md#badger-lynx-and-highland-ram-on-the-shared-quadruped-1298).

- `badger.jpg`, `lynx.jpg`, `highland-ram.jpg`: the shipped animal (top) and the new one (bottom) in `Idle` at mmorpg's game camera (12 m, 0.42 rad, 50°). From left to right: the camera's own 1080p pixels, zoomed in, zoomed in without the normal map, and the wireframe with its triangle count.
- `*-clips.jpg`: every clip of the new animal, ten frames each, with the frame numbers. The travelling clips play in place.

The shipped animals are built with `wildlife.py` from before this change. Rebuild the new ones and the sheets:

```sh
bun scripts/build-greyhaven-wildlife.ts --out .artifacts/greyhaven-wildlife
<blender> -b --factory-startup -P scripts/review-creature.py -- --out lynx.png <shipped>/lynx.glb .artifacts/greyhaven-wildlife/animals/lynx/lynx.glb
<blender> -b --factory-startup -P scripts/review-creature.py -- --out lynx-clips.png --strips 10 .artifacts/greyhaven-wildlife/animals/lynx/lynx.glb
```
