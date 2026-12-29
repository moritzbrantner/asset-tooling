# The field round a siege

What lies and grows round the castles of [Siege](https://github.com/moenarch-games/siege): woods, undergrowth, rocks, water plants and the ground, the besiegers' camp, what they lay across a moat, and how people move. One rolling release, `siege-field` (`siege-field.kit.tar`, 7 MB, 5 MB gzipped), beside [`siege-castle`](siege-castle.md), [`siege-garrison`](siege-garrison.md) and [`siege-tower`](siege-tower.md).

![In the game](../review/siege-field/game.jpg)
![What the recipe makes](../review/siege-field/things.jpg)

The camera is above the field, 9 m from the nearest thing and 60 to 400 m from a tree, and a browser downloads all of it. So most of the kit is not new: it is the released Greyhaven kits at the size that camera needs.

## What is in it

Keys are `siege-field.<piece>`. Metres, +Y up.

| Pieces | From |
| --- | --- |
| `tree.oak-1`, `-2`, `.birch`, `.alder` | [Greyhaven trees](greyhaven-trees.md), from their `lod1` on |
| `tree.spruce-1`, `-2`, `.pine` | [Greyhaven pines](greyhaven-pines.md), from their `lod1` on |
| `bush.hazel`, `.hawthorn`, `.bramble` | [woodland bushes](woodland-bushes.md) |
| `rock.block-1`, `-2`, `.outcrop` | [limestone rocks](limestone-rocks.md) |
| `water.reeds`, `.rushes`, `.sedge`, `.lilies` | [marsh plants](greyhaven-marsh-plants.md) |
| `flower.yellow`, `.white`, `.red` | [meadow](greyhaven-meadow.md) |
| `camp.cart`, `.barrel-group`, `.crate-stack`, `.log-stack`, `.grain-sacks`, `.chopping-block` | [settlement props](settlement-props.md) |
| `ground.grass`, `.path`, `.mud`, `.sand`, `.forest` | [Greyhaven terrain](greyhaven-terrain.md): a colour and a normal map each, for a layered surface |
| `thing.rope` | half a metre of three-strand rope along +Y, 1 thick: lay it end on end and scale only its thickness |
| `thing.hanger` | an iron strap 1 m long along +Y, to be stretched |
| `thing.fascine-a`, `-b` | bundles of brushwood 4.3 m long, laid side by side into water |
| `thing.planks-a`, `-b` | planks 4.7 m long on battens, laid over them; the foot is their underside |
| `thing.pavilion`, `.tent-a`, `.tent-b`, `.fire`, `.log-seats`, `.hurdle`, `.stakes` | the camp; `fire` says in the descriptor where its `flame` is |
| `motion.people` | the limbs of `siege-garrison`'s and `siege-tower`'s people without a mesh, and 32 clips |

The rest of a camp is `thing.*`: made by [`siege_field.py`](../adapters/blender/siege_field.py) in one Blender run on one atlas, painted from a CC0 plank scan (`old_planks_02`) and noise.

## Levels of a wood

The released trees end in a closed hull, which reads as a green balloon from above. Here a tree's coarser levels keep their leaf cards: fewer, each larger about its own middle, over simplified wood ([`src/thinned-tree.ts`](../src/thinned-tree.ts)). An oak goes 3,466, 830 and 290 triangles. Siege changes at 120 and 300 m and draws some 6,000 trees.

## Smaller textures without encoding them again

A KTX2 file keeps its mip levels apart. [`src/ktx2-levels.ts`](../src/ktx2-levels.ts) leaves out the finest and writes the others as they are, for UASTC and for ETC1S. So 1024 px maps become 512 or 256 px ones without loss, `ktx` or a second lossy pass.

## Movements

`FIELD_MOTIONS` in the build names the clips of the [animation kit](humanoid-animations.md) that are fitted to the people's eleven limbs: three ways to stand, talking, drinking and sitting, a walk, a brisk walk, a limp and a jog that keep their feet planted, pushing, hauling, hammering and lifting, blows, being knocked down and getting up, and four ways to die. The descriptor's `motions.clips` has each one's length and `metresPerLoop` on these figures. Drawing a bow, swinging the ram and giving up stay `siege-garrison`'s own.

## Build

```sh
git lfs pull --include="assets/canonical/poly-haven.old-planks-02-diff-*/**"
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-siege-field.ts --out <directory>
```

About a minute. It fetches the live releases it takes from and names their checksums in `lineage.json`; a change to one of them reaches this kit when it is built again. It needs KTX-Software's `ktx`.

## Where it departs from the standard

- **Twenty materials.** They are the source kits' own; a wood, a hedge and a pile of crates share none.
- **No collision.** What stops a stone or an arrow is Siege's to say.

## Adding a piece

A line in `FIELD_TAKEN` for something released, a function in the recipe for something new.
