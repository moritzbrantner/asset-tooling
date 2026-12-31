# Trees: which path to use

There is one tree path per use ([#1304](https://github.com/moritzbrantner/asset-tooling/issues/1304)):

- **A tree kit grows with [MTree](mtree.md).** New species are data for an existing kit recipe, not a new generator.
- **A Studio graph uses the [Tree](geometry-nodes.md#tree) node.** It is measured against Modular Tree, and [#1259](https://github.com/moritzbrantner/asset-tooling/issues/1259) brings it to MTree's spread. Until then, saved graphs may keep Studio's MTree node.

Do not add a third generator. If one of these lacks something, extend it.

## How a kit describes a tree to MTree

| Described by | Adapter | Used by |
| --- | --- | --- |
| Crown base, reach and card count; the wood is reduced to a triangle budget | `mtree_wood` in [`world_sources.py`](../adapters/blender/world_sources.py) | The broadleaves of [`greyhaven-trees`](greyhaven-trees.md), their [component builds](greyhaven-trees.md#partial-regeneration) and the [recipe server](recipe-server.md)'s previews |
| MTree's own fields (`mtree.*`) | `grow` in [`mtree_tree.py`](../adapters/blender/mtree_tree.py) | The spruces and firs of [`greyhaven-pines`](greyhaven-pines.md) |
| Branch levels: how many branches, where, how long, at what angle | `level_chain` in `mtree_tree.py`, `skeleton` in [`greyhaven_trees.py`](../adapters/blender/greyhaven_trees.py) | The Scots pines, snag and sapling of `greyhaven-pines`, the dead oak of `greyhaven-trees`, and [`greyhaven-old-growth`](https://github.com/moenarch-games/kit-nature/blob/main/kits/greyhaven-old-growth.md) |

For a new tree, take the branch levels unless its bark must be one joined surface.

Before [#1381](https://github.com/moritzbrantner/asset-tooling/issues/1381) the last row used two older generators, space colonization and a seeded random walk. Both are deleted.

## A new species

Start from a species' numbers instead of guessing them. [`scripts/tree-species.ts`](../scripts/tree-species.ts) grows one of the 958 trees or the shrubs of [TreeGen Studio](https://github.com/SamG-Coder/ProcThreeTree) (MIT, pinned) from four seeds, measures them and prints the average by the names of [`greyhaven-trees.json`](../assets/recipes/greyhaven-trees.json):

```sh
bun scripts/tree-species.ts --find hornbeam
bun scripts/tree-species.ts "European Hornbeam" --height 12
```

It is a reference and not a third generator: MTree grows the tree, and nothing of TreeGen Studio's goes into a kit. On the species the kit already has, its numbers and ours are near each other (2026-12-31; metres, then shares of the height):

| | Height | Trunk radius ÷ height | `grow.base` | `grow.radius` |
| --- | --- | --- | --- | --- |
| English Oak, `oak` | 10.3, 12 | 0.038, 0.038 | 0.28, 0.32 | 0.61, 0.50 |
| European Beech, `beech` | 18.2, 16 | 0.029, 0.025 | 0.29, 0.38 | 0.39, 0.32 |
| Silver Birch, `birch` | 14.1, 13 | 0.015, 0.013 | 0.32, 0.27 | 0.22, 0.25 |
| Black Alder, `alder` | 15.6, 11 | 0.019, 0.020 | 0.33, 0.15 | 0.28, 0.24 |

The crown is measured to its outermost leaves, where `grow.radius` is how far MTree's limbs reach, so take a little less. The crown's shape, bark kind and leaf colours are printed for choosing the rest.

[AstrobotanyJS](https://github.com/AdamJSturrock/AstrobotanyJS) (MIT) was looked at on the same day and is not used: it grows glowing alien plants, and no game asks for them.

## Wood that is not a tree

These make loose pieces of wood and grow no tree, so MTree has no part in them: the logs, stumps and branch piles of [`greyhaven-deadwood`](https://github.com/moenarch-games/kit-nature/blob/main/kits/greyhaven-deadwood.md) (from scans, #1495), and, drawn as bent tubes, the surface roots and fallen branches of `greyhaven-old-growth`, and the dead stubs and buttress roots of the giant pines (`bent_limb` in `greyhaven_trees.py`).

Two other recipes put new crowns on the Quaternius trunks of the [`greyhaven-nature` bundle](https://github.com/moenarch-games/kit-nature/blob/main/kits/greyhaven-nature.md) (`broadleaf_crown.py`, `conifer_crown.py`), and the toy trees of `zoo-scenery` and [`raid-forest`](https://github.com/moenarch-games/raid-defense/blob/main/kits/raid-forest.md) are lathed shapes in another style. Neither grows a skeleton.
