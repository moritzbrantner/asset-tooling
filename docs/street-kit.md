# Street kit

What stands in a town's streets and what its houses, roads and lawns are laid with, for [Green Wave](https://github.com/moenarch-games/greenwave), which builds whole districts from OpenStreetMap, and for any other game with a town seen from above. Built to the [kit standard](kit-standard.md) as one rolling release, `street-kit` (`street.kit.tar`): 33 pieces on one material, and seven surfaces that repeat. The recipes are [`street_kit.py`](../adapters/blender/street_kit.py) (the pieces and their atlas) and [`street_surfaces.py`](../adapters/blender/street_surfaces.py) (the surfaces, painted with numpy). Nothing in it comes from a third party.

![Signals, lamps, signs and furniture](../review/street-kit/props.jpg)

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-street-kit.ts [--textures full|half] --out <directory>
```

## Pieces

Each key is `street.<piece>`. Metres, +Y up. The origin is on the ground at the foot; posts, trunks and hedges reach below it.

| Piece | What it is |
| --- | --- |
| `signal.post`, `signal.mast` | a signal beside the road; one with a second head on an arm over it |
| `lamp.street`, `lamp.path` | lamps for a road and for a path |
| `sign.stop`, `.give-way`, `.priority`, `.crossing`, `.bus-stop`, `.cycle` | signs as they stand in Germany |
| `sign.limit-20` to `-120` | the limits 20, 30, 40, 50, 60, 70, 80, 100 and 120 |
| `bench`, `bin`, `bollard`, `shelter`, `cycle-stand` | furniture |
| `tree.linden`, `.maple`, `.birch`, `.young`, `.pine`, `.spruce`, `bush-1`, `bush-2`, `hedge` | green, with three levels for trees |

**+X** is the way a signal, a sign, a lamp, a bench and a shelter look. A mast's arm reaches along +Z, which is over the road for those who come towards the signal and have it on their right. The lenses are dark: the descriptor's `lenses` are their middles, red, amber and green for each head, for a game to light the one that is on.

![Trees at their three levels](../review/street-kit/trees.jpg)

## Surfaces

`surface.<name>` is a quad that carries a material to be laid by the metre. They are pages of their own, because a surface that runs along a street or a wall has to repeat, which a cell of an atlas cannot without cutting the geometry at every repeat. That is why the kit has eight materials and not one.

- **`roof-tiles`, `roof-flat`, `asphalt`, `paving`, `setts`** are nearly neutral: vertex colours or a tint make red, brown or slate roofs and old or new roads of them. `grass` is green. The descriptor's `repeat` is their size in metres. Nothing in them stands out, or it would be seen again at every repeat from above.
- **`facades`** is a page of storeys. Row n of the descriptor's `rows`, from the top, is one storey, `storey` (3) metres high; along the wall it repeats after `bays` (16) bays of `bay` (3) metres. Stack one row per storey, a ground floor first, and give a wall a whole number of bays so that no window is cut. Plaster is nearly white for a tint; brick has its own red. `-blank` rows have no windows: party walls, gables and parapets.

![The page of facades](../review/street-kit/facades.jpg)

Row by row: `plaster`, `plaster-ground` (a door in the second of every four bays), `plaster-blank`, `school`, `slab` (flats with balconies), `garage`, `shop`, `office`, `glass`, `shed`, `shed-light`, `church`, `brick-blank`, `brick`, `brick-ground`, `brick-blank-2` (the same as `brick-blank`, so that the last row has a plain neighbour).

## Style

Made to be looked at from 60 m to a few kilometres: plain shapes, natural but calm colours, and nothing brighter than the traffic. Pieces are not baked [high to low](high-to-low.md); a pixel covers 2 cm at the closest. Occlusion ships in `COLOR_0`.
