# Trees: which path to use

There is one tree path per use ([#1304](https://github.com/moritzbrantner/asset-tooling/issues/1304)):

- **A tree kit grows with [MTree](mtree.md).** New species are data for an existing kit recipe, not a new generator.
- **A Studio graph uses the [Tree](geometry-nodes.md#tree) node.** It is measured against Modular Tree, and [#1259](https://github.com/moritzbrantner/asset-tooling/issues/1259) brings it to MTree's spread. Until then, saved graphs may keep Studio's MTree node.

Do not add a third generator. If one of these lacks something, extend it.

## Older skeletons still in use

These grow parts of published kits, so they stay until those pieces move to MTree. Use them for nothing new.

| Skeleton | Where | Who uses it |
| --- | --- | --- |
| Space colonization (`scaffold`, `attractors`, `colonize`) | [`greyhaven_trees.py`](../adapters/blender/greyhaven_trees.py) | The Scots pines of [`greyhaven-pines`](greyhaven-pines.md), and the [component builds](greyhaven-trees.md#partial-regeneration) that the [recipe server](recipe-server.md) previews broadleaves with |
| Seeded random walk (`skeleton`, `grow`) | [`greyhaven_trees.py`](../adapters/blender/greyhaven_trees.py) | The dead oak of [`greyhaven-trees`](greyhaven-trees.md), the snag and the sapling of `greyhaven-pines`, [`greyhaven-old-growth`](greyhaven-old-growth.md) and the branches of [`greyhaven-deadwood`](greyhaven-deadwood.md) |

Two other recipes put new crowns on the Quaternius trunks of the [`greyhaven-nature` bundle](greyhaven-nature-bundle.md) (`broadleaf_crown.py`, `conifer_crown.py`), and the toy trees of `zoo-scenery` and [`raid-forest`](raid-forest.md) are lathed shapes in another style. Neither grows a skeleton.
