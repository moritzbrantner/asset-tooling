# The bog toad, cave bat and marsh adder with baked bodies (#1299)

Not yet reviewed by the owner. See [the docs](../../docs/greyhaven-wildlife.md#bog-toad-cave-bat-and-marsh-adder-1299).

- `bog-toad.jpg`, `cave-bat.jpg`, `marsh-adder.jpg`: the shipped animal (top) and the new one (bottom) at mmorpg's game camera (12 m, 0.42 rad, 50°), the toad in `Idle`, the bat in `Dive_Windup` and the adder in `Warn_Hiss_Loop`. From left to right: the camera's own 1080p pixels, zoomed in, zoomed in without the normal map, and the wireframe with its triangle count.
- `*-clips.jpg`: every clip of the new animal, ten frames each, with the frame numbers. The travelling clips play in place, and the bat, whose origin is its centre, is held 0.6 m over the ground.

The shipped animals are the release's own files from before this change. Rebuild the new ones and the sheets:

```sh
bun scripts/build-greyhaven-wildlife.ts --out .artifacts/greyhaven-wildlife
<blender> -b --factory-startup -P scripts/review-creature.py -- --out toad.png <shipped>/greyhaven.wild.bog-toad/default.gltf .artifacts/greyhaven-wildlife/animals/bog-toad/bog-toad.glb
<blender> -b --factory-startup -P scripts/review-creature.py -- --out bat-clips.png --strips 10 --lift 0.6 --yaw 75 .artifacts/greyhaven-wildlife/animals/cave-bat/cave-bat.glb
```
