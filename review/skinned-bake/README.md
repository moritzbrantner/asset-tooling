# The skinned bake on the wildlife doe (#1324)

`doe.jpg`: the doe as `greyhaven-wildlife` ships her (top) and in the baked coat (bottom), in `Idle` at mmorpg's game camera (12 m, 0.42 rad, 50°). From left to right: the camera's own 1080p pixels, zoomed in, zoomed in without the normal map, and the wireframe with its triangle count.

She keeps her 2,096 triangles, 46 joints and clips. Seven materials become one, with a 512 px colour map, a 512 px normal map and a 256 px packed occlusion, roughness and metallic map.

This is a review build. The release still ships the doe on top; [#968](https://github.com/moritzbrantner/asset-tooling/issues/968) needs the owner's approval before her coat changes. Rebuild both:

```sh
bun scripts/build-wildlife-coat.ts --out .artifacts/wildlife-coat
<blender> -b --factory-startup -P scripts/review-creature.py -- --out doe.png .artifacts/wildlife-coat/doe/before/doe.glb .artifacts/wildlife-coat/doe/after/doe.glb
```
