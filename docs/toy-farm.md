# Toy farm

Everything [My Farm](https://github.com/moenarch-games/my-farm) shows that is not a person, in one bright toy style: the rolling release `toy-farm`. It has the farm's buildings and machines with the parts that move, crops in three stages, every good, tool and piece of furniture, trees, fences, a road with cars, the pictures for the game's lists, and six animals. It goes with the [toy people](toy-people.md) and keeps the [farmhouse and silo](farm-structures.md) My Farm already has.

![The buildings](../review/toy-farm/farm.jpg)

![The animals](../review/toy-farm/animals.jpg)

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-toy-farm.ts --out <directory> [--only cow,hen]
```

The build takes two minutes and needs no network, no LFS payloads and no KTX tool. Most of it is the pictures.

## What is in the release

| File | What | Download |
| --- | --- | --- |
| `toy-farm.pieces.glb` | every outdoor piece, good and tool as a node of its name, meshopt | 0.9 MB |
| `toy-farm.home.glb` | the furniture, floors and walls (`home-*`), for when somebody goes indoors | 0.14 MB |
| `toy-farm.icons.webp` | one sheet of 128 px pictures on nothing | 0.14 MB |
| `toy-farm.animal.<name>.glb` | `cow`, `calf`, `dog`, `cat`, `hen`, `chick`: one skeleton with its clips and one skinned mesh per look | 0.2 to 0.4 MB |
| `toy-farm.animal.<name>.animation-catalogue.json` | its clips: length, speed, when its feet stand | |
| `toy-farm.descriptor.json` | per piece its triangles, its bounds and the numbers below; the cells of the icon sheet; the animals' looks | |
| `toy-farm.tar` | the same models as a `gltf-resources-v1` bundle with plain meshes ([asset bundles](asset-bundles.md)) | |

Metres, one tile is 1 m, +Y up, fronts look along +Z. The origin is the middle of the footprint on the ground, or, for a part that moves, where it turns. People are 0.8 m tall outdoors (toy people at half size) and about 1.05 m indoors, where a room's tile is 0.64 m.

**One material, no texture.** The colour lies in the vertices, with the shade of the creases in it. The alpha of the vertex colour says how much a spot glows: 1 is not at all.

## Pieces

| Pieces | Numbers in the descriptor |
| --- | --- |
| `farmhouse`, `silo` | `chimney` (where smoke rises), `door`; `bins` (where a `silo-bin` stands for each upgrade), `slots` |
| `barn-0` to `barn-3` (its upgrades), `barn-door` | `doors` (the hinges of the two leaves), `slots` (places for goods, in the order to fill them) |
| `feed-mill`, `feed-mill-sails` | `sails` (turn them about Z), `hopper`, `spout`, `slots` (where full sacks stand) |
| `chicken-coop` | `ground` (two corners of where hens may walk), `nests` (where eggs lie), `brood`, `feeder`, `water` |
| `cow-pasture`, `milk-churn` | `ground`, `shelter`, `feeder`, `water`, `churns` |
| `delivery-board`, `note`; `tool-shed`; `farm-shop`, `crate` | `notes`; `hooks`, `lean`; `slots`, `customer`, `seller` |
| `crop-soybean-*`, `crop-carrot-*`, `crop-potato-*`, `crop-tomato-*`, each `early`, `mature`, `ready` | a whole plot's planting on the soil at y = 0 |
| `item-*` (every good, `item-coin`, `item-star`), `tool-*` (grip at the origin, handle along +Y), `basket`, `seed-pouch`, `tray` | |
| `home-*`: furniture, `home-oven` and `home-oven-locked`, `home-door`, `home-window`, floors and walls by the tile | `footprint` in room tiles, the oven's `fire`, `door` and `shelf` |
| `tree-*`, `bush*`, `flowers-*`, `sunflowers`, `grass-tuft`, `rocks`, `pond`, `well`, `hay-roll`, `scarecrow`, `farm-gate`, `rail-fence`, `fence-post`, `path`, `road` | `long`, `lanes` |
| `car-red`, `car-yellow`, `car-pickup`, `car-van`, `car-wheel` | `wheels`; a car looks along **+X**, a wheel turns about Z with its outer face to +Z |
| `puff` (smoke, dust), `heart` | |

![Crops](../review/toy-farm/crops.jpg)

![Goods and tools](../review/toy-farm/goods.jpg)

![At home](../review/toy-farm/home.jpg)

![Outdoors](../review/toy-farm/nature.jpg)

## Pictures

`icons.cells` in the descriptor gives each picture's column and row: `item-<good>`, `tool-<tool>`, `home-<decoration>` and `build-<structure>`. They are rendered from the pieces themselves, so a good in a list is the good on the shelf.

![The icon sheet](../review/toy-farm/icons.jpg)

## Animals

The [animal animation kit](https://github.com/moenarch-games/kit-characters/blob/main/kits/animal-animations.md)'s cow and hen are painted after nature and stand oddly beside toy people. These are the toys: big heads, short legs, flat colours. They are on that kit's skeleton profiles, joint for joint, and their clips come from its gait tables and behaviours, planned for the toys' own legs. So the same names, the same catalogue and the same rules apply: what the build measures there (a planted foot that slides, a wrong speed, an open loop) fails the build here too.

| Animal | Looks (meshes `<animal>.<look>`) | Triangles | Height |
| --- | --- | --- | --- |
| `cow` | `pied`, `brown`, `ginger` | 1,956 | 1.45 m |
| `calf` | `pied`, `brown` | 1,708 | 1.2 m |
| `dog` | `collie` | 1,493 | 0.66 m |
| `cat` | `tabby`, `grey` | 1,441 to 1,833 | 0.5 m |
| `hen` | `white`, `brown`, `grey` | 1,024 | 0.5 m |
| `chick` | `yellow` | 742 | 0.125 m |

Show one look of a file and hide the others: they share the skeleton and the clips. A game draws hens and chicks larger than life; walk an animal at `metresPerSecond` times its scale and the feet stay where they are planted.

Clips: `Idle`, `LookAround`, `Eat`, `Drink`, `Walk`, `Trot`, `TurnLeft`, `TurnRight`, `LieDown`, `Rest`, `FallAsleep`, `Sleep`, `WakeUp`, `GetUp`, `Shake`, `Groom`, `Petted`, `Call`, `Startle` and the layers `EarFlick` and `TailSwish` for the four-legged; the pets also `Gallop`, `Sniff`, `SitDown`, `Sit`, `SitUp`, `Scratch`, `PlayBow`, `TailWag`, `Pounce`; the birds `Run`, `Brood`, `Preen`, `Flap` and `ScratchGround`.

## Editing

- [`toy_farm.py`](../adapters/blender/toy_farm.py) has a function per building, tree and car, [`toy_farm_goods.py`](../adapters/blender/toy_farm_goods.py) per crop, good, tool and piece of furniture. Both build with [`raid_settlement_shapes.py`](../adapters/blender/raid_settlement_shapes.py). A new piece is a function under `@piece("name", numbers…)`; a new picture is a line of `ICONS`.
- [`toy_animals.py`](../adapters/blender/toy_animals.py) holds an animal as a table: the places of its joints, its looks and its temperament. A new coat is a look; a new animal is an entry of `TOYS` with a function that lays its skin along the joints.
- [`toy_farm_review.py`](../adapters/blender/toy_farm_review.py) draws the pictures above; its head says how to run it.

## Source

Original scripted geometry and clips. Quaternius' Farm Buildings and Farm Animals and Kenney's Furniture, Food and Nature Kits (all CC0) were looked at first: their buildings do not come apart into doors, sails and nests, have no upgrades and differ in style from My Farm's house and silo, and their animals have a handful of clips on other skeletons.
