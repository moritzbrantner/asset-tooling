# Marsh lurker, spider, river crayfish and doe (#968)

Rendered in EEVEE from a local build. These are Blender renders at the angle of mmorpg's game camera, not captures from the game.

- `marsh-lurker.jpg`, `spider.jpg`, `river-crayfish.jpg`: the shipped model, the first candidate (whose triangles the owner found too many) and this one, top to bottom. `doe.jpg`: shipped and new. From left to right: the game camera's own 1080p pixels at 12 m, zoomed in, zoomed in without the normal map, and the wireframe with its triangle count. Made by [`scripts/review-creature.py`](../../scripts/review-creature.py).
- `levels.jpg`: LOD0, `lod1`, `lod2` and `lod3`, shaded and as wireframes, drawn here much closer than they switch in. The crayfish's and doe's far levels smear at the atlas seams; the lurker and spider are unwrapped in long strips and keep their pattern.
- `clips-<animal>.jpg`: every clip as a strip of seven frames, first to last, in the order `Alert`, `Attack_A`, `Attack_B`, `Death`, `Eat`, `Hit`, `Idle`, `Run`, `Walk`, `hit_flinch_left`, `hit_flinch_right`, `hit_knockback`, `hit_stagger` (the crayfish has no `hit_` clips; the doe has `Eat`, `Idle`, `Walk`). [`render.py`](render.py) makes these and the levels.
