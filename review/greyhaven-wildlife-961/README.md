# Bear and boar redesign review (#961)

Renders of the redesigned bear and boar ([docs](../../docs/greyhaven-wildlife.md#bear-and-boar-redesign-961)) in EEVEE under a sun in headless
Blender 5.2.2, from the `greyhaven-wildlife` bundle this branch builds; the shipped versions are built from `main`'s recipe with
[`../greyhaven-wildlife-945/build.py`](../greyhaven-wildlife-945/build.py). Owner review runs in the Production Studio, with the
shipped entries as the baseline; nothing here approves either animal.

- `<animal>-before-after.jpg`: the shipped animal (top) and the redesign (bottom) at `Idle` frame 0, from its left front, left
  side, front and right rear, and at mmorpg's game camera (50° field of view, 0.42 rad pitch, 12 m) as the true 1080p pixels,
  enlarged.
- `<animal>-lod.jpg`: LOD0, `lod1`, `lod2` and `lod3` at `Idle`, at `Run` frame 4 and at the game camera.
- `strips/<animal>-<clip>.jpg`: every clip, about ten evenly spaced frames from the animal's left (top row) and three-quarter
  front (bottom row); the attacks' contact frame is marked red.

The scripts, run with `blender -b --factory-startup -P <script> -- ...`: `shots.py` renders named stills of a GLB or glTF
(`close`, `side`, `front0`, `rear`, `game`, ...), `strips.py plan|tile` lists and tiles the strips' frames, `beforeafter.py`
and `grid.py` compose the sheets (Python with Pillow), and `ground.py` prints each clip's lowest mesh point, the measure behind
the planted-feet rework.
