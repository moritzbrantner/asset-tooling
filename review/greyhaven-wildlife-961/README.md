# The boar and the bear on the shared quadruped (#961)

The owner approved the boar on 2026-12-24 and asked for the bear without its standing back hair; the bear here is that revision, not yet reviewed. See [the docs](../../docs/greyhaven-wildlife.md#bear-and-boar-on-the-shared-quadruped-961).

- `boar.jpg`, `bear.jpg`: the shipped animal (top) and the new one (bottom) in `Idle` at mmorpg's game camera (12 m, 0.42 rad, 50°). From left to right: the camera's own 1080p pixels, zoomed in, zoomed in without the normal map, and the wireframe with its triangle count.
- `boar-clips.jpg`, `bear-clips.jpg`: every clip of the new animal, ten frames each, with the frame numbers.

The shipped animals are built with `main`'s `wildlife.py` from before this change. Rebuild the new ones and the sheets:

```sh
bun scripts/build-greyhaven-wildlife.ts --out .artifacts/greyhaven-wildlife
<blender> -b --factory-startup -P scripts/review-creature.py -- --out boar.png <shipped>/boar.glb .artifacts/greyhaven-wildlife/animals/boar/boar.glb
<blender> -b --factory-startup -P scripts/review-creature.py -- --out boar-clips.png --strips 10 .artifacts/greyhaven-wildlife/animals/boar/boar.glb
```
