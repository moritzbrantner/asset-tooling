# Wasteland kit

Survivors, vehicles, bases and resource sites of a post-apocalyptic wasteland for [Dustline](https://github.com/moenarch-games/dustline) ([#1366](https://github.com/moritzbrantner/asset-tooling/issues/1366)), built to the [kit standard](kit-standard.md). It is one rolling release, `wasteland-kit` (`wasteland.kit.tar`): 112 pieces on one opaque material. The recipes are [`wasteland_kit.py`](../adapters/blender/wasteland_kit.py) (the pieces) and [`wasteland_atlas.py`](../adapters/blender/wasteland_atlas.py) (their atlas, painted with numpy). Nothing in it comes from a third party.

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-wasteland-kit.ts [--textures full|half] --out <directory>
```

[`scripts/build-wasteland-kit.ts`](../scripts/build-wasteland-kit.ts) paints the atlas in one run, then builds every piece and level in a run of its own that takes the atlas pages as inputs. It needs KTX-Software's `ktx` CLI, but no network, GPU or LFS payloads.

## Pieces

| Keys | What |
| --- | --- |
| `person.<trade>.<woman\|man>` | `hand` (no profession), `soldier`, `farmer`, `driver`, `mechanic`, `medic`, `scout` |
| `person.<child\|youth>.<girl\|boy>` | children: up to about ten years, 1.12 m tall, and from then on, 1.48 m |
| `vehicle.truck`, `vehicle.buggy`, `wreck.*` | a six-wheeled hauler and a gun buggy, and what is left of them |
| `vehicle.ram`, `vehicle.wain` | the Rustmarch's armoured wall-breaker and the Saltwalkers' sail wagon, with their wrecks |
| `load.<good>`, `pack.<good>` | water, food, fuel and scrap on the truck's bed and on a back |
| `building.*`, `frame.*`, `ruin.*` | `camp`, `shelter`, `greenhouse`, `condenser`, `workshop`, `storehouse`, `barracks`, `infirmary`, `guard-post`: finished, being built, destroyed |
| `building.lantern-house`, `building.deep-well`, `building.eyrie` | what only the Lanternfolk, Thornwell and the Kestrels build, with their frames and ruins |
| `camp.<clan>`, `banner.<clan>` | what a people makes of `building.camp`, drawn over it, and its sign on a pole: `lanternfolk`, `rustmarch`, `saltwalkers`, `thornwell`, `kestrels` |
| `garb.<clan>.<woman\|man>` | what a people wears over any trade |
| `deposit.<good>.<full\|half\|low>` | a resource site while it lasts, half gone and nearly used up |
| `scenery.*` | three rocks, three broken walls, a burnt hulk, two bushes, a stretch of old road |

## Style

The player looks from above, from 15 m to 150 m, so outline and colour do the work.

- **Everything is made of something else.** Trucks carry container doors for sides, roofs are sheet and tarpaulin, the condenser stands on a tank. Paint is chipped to rust and nothing is quite square. What still works glows: lamps, visors and a few screens are the only clean, cold things.
- **People** tell their profession by head and hands first: a crested helmet and a rifle, a wide straw hat and a hoe, goggles and a scarf, a cap, tool and pack, a white pack with a green cross, a sand-coloured cloak and a staff with a rag. Their proportions are natural; a game that wants them larger scales them.
- **Women and men** differ in outline, not only in colour. Women are narrower in the shoulder, 1.70 m tall, and wear a skirt or a long coat, and their hair in braids, a knot or a tail that stands out behind. Men are broader, 1.84 m tall, wear trousers and a beard. Soldiers of both wear the same armour; the coat's skirt and the tail under the helmet tell them apart. A woman's `belly` is a node of its own, shown only while she expects a child.
- **Children** are smaller, with larger heads and bare arms, and carry no profession.
- **Buildings** each own a silhouette from above: a ribbed hull with a dish and a mast, a low patched tent, a film tunnel, a fan of blades on a tank, an open shed with a gantry crane, three silos, a dark bunker, a white module with a cross, a tower.
- **A tribe** is told by separate meshes, not by textures: roofs, shoulders, bonnets and flags. The game gives them their colour.

### The five peoples

Each people has one outline that recurs in its camp, its sign, its dress and what only it has, so that it is told without its colour, from the game's height, down to the coarsest level ([in grey](../review/wasteland-kit/camps-grey.jpg)):

| | Camp | Sign | Dress | Its own |
| --- | --- | --- | --- | --- |
| Lanternfolk | a mast with a wheel of lamps, lines of light to every corner | a lamp in a ring | a light on a pole over the shoulder, a pale hood | lantern house |
| Rustmarch | four stacks, a cog, a boom, a fence of bonnets | a cog | shoulder plates, two pipes up the back | ram |
| Saltwalkers | the hall lies under sails, wheels lean at its side | a sail | a long cloth behind | salt wain |
| Thornwell | a hedge, a roof that grows, a green arch | a leaf on a wreath | a mantle of leaves and an apron; a woman wears the key of the well | deep well |
| Kestrels | three spires with wings, a black awning, a perch | two wings | folded wings and a high collar | eyrie |

They are pieces over the shared ones, not copies of them: a camp's dressing goes over the one `building.camp`, a garb over any of the seven trades. Dressing the fourteen grown figures anew for each people would have made 70 more; this is ten small garbs. Their colour is the game's, by the [tribe layer](#layers).

Pieces are modelled directly and not baked [high to low](high-to-low.md). At the closest camera a pixel covers about 2 cm of the ground, so the dents and seams a bake would carry vanish or are painted into the atlas; what can be seen, such as ribs, rails, racks and straps, is modelled. The occlusion of each piece against itself and the ground is computed per corner and ships in `COLOR_0`.

## Frame

Metres, +Y up, right-handed. **+X** is ahead: where a survivor looks, a vehicle drives, a gun points. The origin is on the ground in the middle. Foundations reach 0.8 m below it. A load has the origin of the truck it lies on, a pack its own middle, and a rock the middle of the 2 m cube it is scaled from. Each key is `wasteland.<piece>`.

## Descriptor

The `wasteland-kit-descriptor` attachment is on `wasteland.person.hand.woman`. Every asset has its `bounds`, `footprint`, `collisionProxies` (the boxes `dustline-sim` collides with, whatever sticks out of them), `lods`, and `parts`: every drawn node with its origin in the piece. Some have more:

| Field | On | Value |
| --- | --- | --- |
| `height`, `stride`, `clips` | people | metres; the metres one loop of each gait covers; seconds and whether it loops, per clip |
| `expecting` | women | the nodes to leave out, with their layers, unless she expects a child |
| `wheels` | vehicles | the nodes that turn about Z; their places are in `parts`, as high as their radius |
| `seats`, `bed`, `exhaust`, `gun` | vehicles | where people sit, the box a load fills, where smoke leaves, the gun's pivot and muzzle |
| `doors`, `work`, `stand`, `muzzle` | buildings | where people go in, work, keep watch, and fire from |
| `smoke`, `sparks` | buildings | where an effect starts |

## Layers

A node may have the children `<node>.tribe` and `<node>.glow`.

- **`.tribe`** is near white. Multiply its base colour by the tribe's colour, per instance.
- **`.glow`** is a lamp. Draw it unlit or emissive while it burns, and plain when it doesn't.

A **garb**'s nodes are named after limbs. Hang each on the limb of that name of a `person` of the same sex, in whatever pose: its origin is that limb's joint.

They share the kit's one material. A game that cares for neither draws the piece as it is.

## Movement

A survivor is a tree of rigid limbs, not a skinned mesh: `hips`, `chest`, `head`, and `thigh`, `shin`, `arm` and `hand` with `.l` and `.r`, and a `rifle` or `tool` in the right hand. A scout has field `glasses` in the left one, except in `lod2`. A limb's origin is its joint. The clips are glTF animations of those nodes in the `default` variant and turn every joint, so a pose never keeps a limb of the pose before. `lod1` and `lod2` have the same joints and use the same clips.

`idle`, `walk`, `run`, `carry`, `strike` (work with a tool), `tend`, `aim`, `shoot`, `ready` and `patrol` (a soldier standing and walking), `sit`, `sleep`, `wounded`, `die` (ends lying). A scout also has `look`, with the glasses at the eyes. Children have only `idle`, `walk`, `run`, `carry`, `tend`, `sit` and `sleep`: the kit has no picture of a child hurt or fighting.

A game with hundreds in sight bakes each clip to a few poses, one mesh each, and draws every pose instanced: no skinning, and one draw call per pose, trade and layer.

### Why not the shared humanoids

The issue asked whether `humanoid-body-male` and `-female` with wasteland clothes suit a game that shows 100 to 250 people from 15 m and more. They would work, since render-engine draws skinned instances with WebGPU and with WebGL 2, but they cost too much for what is seen there. Measured on the releases of 2026-11-29:

| | Humanoid body | A survivor of this kit |
| --- | --- | --- |
| Triangles near | 14,318 without clothes | 950 to 1,246 with everything |
| Triangles at 16 to 32 m | 1,746 without clothes | the same 950 to 1,246 |
| Draws for one figure | 12 body regions, then each garment | 1 to 3 (body, tribe, lamps) |
| Joints | 65 | 11 nodes, none on the GPU |
| Posing 200 figures, WebAssembly | 1.9 ms a frame | none: baked poses |
| Joint palettes sent for 200 figures | 0.8 MB a frame | none |
| Download | 40 MB a body, clothes extra | 4.7 MB for all eighteen people |

Posing was timed with a loop that samples two keys a joint and multiplies the hierarchy and the bind matrices, in Node's WebAssembly on a busy 8-core machine. It is a measure of the work, not of a game's frame. No GPU was at hand, so GPU skinning itself was not timed.

There are no wasteland clothes for those bodies either. A game that brings the camera to eye level should use them.

## Edit

Every piece is one function in the recipe and registered in `PIECES`; `Part` holds the shapes they share (boxes, prisms, lathes, lofts, lumps, sheets) and the layers. A surface names a cell of the atlas (`CELLS`), a picture (`DECALS`) or a plain colour (`PAINTS`). At lower levels every cell becomes its mean colour. To see a change, run the recipe in a live Blender, in its own scene:

```python
import bpy, runpy
folder = "adapters/blender/"
common, atlas, kit = (runpy.run_path(folder + name) for name in ("kit_common.py", "wasteland_atlas.py", "wasteland_kit.py"))
atlas["use_common"](common)
kit["use_common"](common)
kit["use_atlas"](atlas)
images = [bpy.data.images.load(page) for page in ("<colour page>", "<packed page>")]
images[1].colorspace_settings.name = "Non-Color"
kit["build"]("vehicle.truck", bpy.context.scene.collection, 0, images)
```

**Cost:** the download is 11.8 MB (12.4 million bytes) of a budget of 12 MB, which is there so that a page that plays Dustline does not make its player wait. With the five peoples it would have come to about 15.5 MB. What made room, without a look being lost:

- Occlusion takes a byte a channel and atlas places two bytes, both normalized as core glTF allows: 32 bytes a corner instead of 44.
- Clips hold no track that never leaves its joint's rest, no key on the line between its neighbours and no key twice, and turns take two bytes a part.
- A level of detail is an asset only if it spares at least 120 triangles, besides halving them. A bundle holds at most 256 assets; this one has 247, so another people needs a second bundle or fewer levels.

The two texture pages (0.6 MB of it) take 5.9 MB of GPU memory as BC7 and 23.7 MB as RGBA8, with their mip chains. One material means one texture binding for everything in view.

Review images are in [`review/wasteland-kit/`](../review/wasteland-kit/).
