# Marsh lurker, spider, river crayfish and doe (#968)

Rendered by [`render.py`](render.py) in EEVEE from a local build, beside the shipped `greyhaven-wildlife` release of 2026-12-23. These are Blender renders at mmorpg's camera angle, not captures from the game.

- `game-camera.jpg`: before (left pair) and after (right pair). In each pair the first tile is the game camera's own 1080p pixels at 12 m, the second zooms in.
- `close.jpg`: after, from the front, the side and behind.
- `levels.jpg`: LOD0, `lod1`, `lod2` and `lod3` side by side. The far levels are drawn here much closer than they switch in: `lod2` and `lod3` smear at the atlas seams, which is what the policy trades for keeping one atlas.
- `clips-<animal>.jpg`: every clip as a strip of seven frames, first to last, in the order `Alert`, `Attack_A`, `Attack_B`, `Death`, `Eat`, `Hit`, `Idle`, `Run`, `Walk`, `hit_flinch_left`, `hit_flinch_right`, `hit_knockback`, `hit_stagger` (the crayfish has no `hit_` clips; the doe has `Eat`, `Idle`, `Walk`).
